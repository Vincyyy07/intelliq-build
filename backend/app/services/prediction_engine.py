import json
import logging
import math
import uuid
from datetime import datetime, timezone
from pathlib import Path

import joblib
import pandas as pd
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.ml.train_models import SERVICE_FEATURES, WAITING_FEATURES
from app.models import (
    Counter,
    CounterStatus,
    PredictionLog,
    ServiceRecord,
    Token,
    TokenStatus,
    User,
    UserRole,
)

logger = logging.getLogger("intelliq.ml")

_MODEL_CACHE: dict[str, object] = {}


def _resolve_model_path(rel_or_abs: str) -> Path:
    p = Path(rel_or_abs)
    if p.is_absolute():
        return p
    backend_root = Path(__file__).resolve().parents[2]
    return backend_root / p


def _load_model(cache_key: str, configured_path: str):
    if cache_key in _MODEL_CACHE:
        return _MODEL_CACHE[cache_key]
    path = _resolve_model_path(configured_path)
    if not path.exists():
        logger.warning("ML model not found at %s; using fallback heuristic", path)
        return None
    model = joblib.load(path)
    _MODEL_CACHE[cache_key] = model
    return model


def _time_context(now: datetime | None = None) -> dict[str, int]:
    dt = now or datetime.now(timezone.utc)
    hour = dt.hour
    dow = dt.weekday()  # 0=Monday .. 6=Sunday
    is_weekend = 1 if dow >= 5 else 0
    is_peak = 1 if (10 <= hour <= 13 or 17 <= hour <= 20) else 0
    return {
        "hour": hour,
        "day_of_week": dow,
        "is_peak_hour": is_peak,
        "is_weekend": is_weekend,
    }


def predict_service_time_min(
    items_count: int,
    service_type: str = "standard",
    hour: int | None = None,
    day_of_week: int | None = None,
    is_peak_hour: int | None = None,
    is_weekend: int | None = None,
    arrival_minute: int | None = None,
) -> tuple[float, bool, dict]:
    settings = get_settings()
    ctx = _time_context()
    features = {
        "items_count": max(1, int(items_count)),
        "hour": hour if hour is not None else ctx["hour"],
        "day_of_week": day_of_week if day_of_week is not None else ctx["day_of_week"],
        "is_peak_hour": (
            is_peak_hour if is_peak_hour is not None else ctx["is_peak_hour"]
        ),
        "is_weekend": is_weekend if is_weekend is not None else ctx["is_weekend"],
        "service_type": (service_type or "standard").strip().lower(),
    }

    model = _load_model("service_time", settings.MODEL_SERVICE_TIME_PATH)
    if model is not None:
        df = pd.DataFrame([features], columns=SERVICE_FEATURES)
        pred = float(model.predict(df)[0])
        out_features = dict(features)
        if arrival_minute is not None:
            out_features["arrival_minute"] = int(arrival_minute)
        return round(max(0.5, pred), 2), True, out_features

    # Fallback heuristic if model artifact not yet trained
    fallback = round((60 + max(1, items_count) * 20 + 15) / 60.0, 2)
    return fallback, False, features


def predict_waiting_time_min(
    queue_length: int,
    items_count: int,
    service_type: str = "standard",
    avg_service_time_min: float | None = None,
    counters_open: int | None = None,
    staff_available: int | None = None,
    hour: int | None = None,
    is_peak_hour: int | None = None,
    day_of_week: int | None = None,
    is_weekend: int | None = None,
    arrival_minute: int | None = None,
) -> tuple[float, bool, dict]:
    settings = get_settings()
    ctx = _time_context()
    features = {
        "queue_length": max(0, int(queue_length)),
        "items_count": max(1, int(items_count)),
        "avg_service_time_min": (
            float(avg_service_time_min) if avg_service_time_min is not None else 3.0
        ),
        "counters_open": max(1, int(counters_open)) if counters_open is not None else 2,
        "staff_available": (
            max(0, int(staff_available)) if staff_available is not None else 2
        ),
        "hour": hour if hour is not None else ctx["hour"],
        "is_peak_hour": (
            is_peak_hour if is_peak_hour is not None else ctx["is_peak_hour"]
        ),
        "day_of_week": day_of_week if day_of_week is not None else ctx["day_of_week"],
        "is_weekend": is_weekend if is_weekend is not None else ctx["is_weekend"],
        "service_type": (service_type or "standard").strip().lower(),
    }

    model = _load_model("waiting_time", settings.MODEL_WAITING_TIME_PATH)
    if model is not None:
        df = pd.DataFrame([features], columns=WAITING_FEATURES)
        pred = float(model.predict(df)[0])
        out_features = dict(features)
        if arrival_minute is not None:
            out_features["arrival_minute"] = int(arrival_minute)
        return round(max(0.0, pred), 2), True, out_features

    fallback = round(max(0.0, queue_length * features["avg_service_time_min"]), 2)
    return fallback, False, features


def log_prediction(
    db: Session,
    model_type: str,
    predicted_value_min: float,
    features: dict,
    counter_id: uuid.UUID | None = None,
    token_id: uuid.UUID | None = None,
) -> None:
    db.add(
        PredictionLog(
            token_id=token_id,
            counter_id=counter_id,
            model_type=model_type,
            model_version="gbr-v1",
            features_json=json.dumps(features),
            predicted_value_min=predicted_value_min,
        )
    )


def live_operational_context(db: Session) -> tuple[float, int, int]:
    """Compute (avg_service_time_min, counters_open, staff_available) from live DB."""
    avg_svc = db.scalar(
        select(func.avg(ServiceRecord.actual_service_min)).where(
            ServiceRecord.actual_service_min.is_not(None)
        )
    )
    counters_open = (
        db.scalar(
            select(func.count(Counter.id)).where(
                Counter.status == CounterStatus.ACTIVE.value
            )
        )
        or 1
    )
    staff_available = (
        db.scalar(
            select(func.count(User.id)).where(
                User.role == UserRole.STAFF.value,
                User.is_active.is_(True),
            )
        )
        or 1
    )
    return (
        round(float(avg_svc), 2) if avg_svc is not None else 3.0,
        int(counters_open),
        int(staff_available),
    )


def estimate_dynamic_wait_minutes(
    db: Session,
    counter: Counter,
    ahead_tokens: list[Token],
    items_count: int = 1,
    service_type: str | None = None,
) -> int | None:
    """Combine per-token predicted service durations ahead with ML waiting-time model."""
    if counter.status != CounterStatus.ACTIVE.value:
        return None
    if not ahead_tokens:
        return 0

    now = datetime.now(timezone.utc)
    remaining_ahead_min = 0.0
    for t in ahead_tokens:
        svc_min = max(0.5, float(t.predicted_service_min or 3.0))
        if t.status == TokenStatus.BILLING.value and t.billing_at is not None:
            b_at = (
                t.billing_at
                if t.billing_at.tzinfo is not None
                else t.billing_at.replace(tzinfo=timezone.utc)
            )
            elapsed_min = max(0.0, (now - b_at).total_seconds() / 60.0)
            remaining_ahead_min += max(0.0, svc_min - elapsed_min)
        else:
            remaining_ahead_min += svc_min

    avg_svc, counters_open, staff_avail = live_operational_context(db)
    ml_wait, used_ml, _ = predict_waiting_time_min(
        queue_length=len(ahead_tokens),
        items_count=items_count,
        service_type=service_type or counter.service_type,
        avg_service_time_min=avg_svc,
        counters_open=counters_open,
        staff_available=staff_avail,
    )

    if used_ml:
        # Blend counter-specific remaining service duration with global ML context
        blended = 0.65 * remaining_ahead_min + 0.35 * ml_wait
        return max(1, int(math.ceil(blended)))
    return max(1, int(math.ceil(remaining_ahead_min)))

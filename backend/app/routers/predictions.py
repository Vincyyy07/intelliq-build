import json
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import get_current_user, require_roles
from app.models import PredictionLog, User, UserRole
from app.schemas.prediction import (
    PredictionLogResponse,
    PredictionResultResponse,
    ServiceTimePredictRequest,
    WaitingTimePredictRequest,
)
from app.services.prediction_engine import (
    live_operational_context,
    log_prediction,
    predict_service_time_min,
    predict_waiting_time_min,
)

router = APIRouter(prefix="/api/predictions", tags=["Predictions"])


@router.post("/service-time", response_model=PredictionResultResponse)
def predict_service_time(
    payload: ServiceTimePredictRequest,
    _: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    pred, used_ml, features = predict_service_time_min(
        items_count=payload.items_count,
        service_type=payload.service_type,
        hour=payload.hour,
        day_of_week=payload.day_of_week,
        is_peak_hour=payload.is_peak_hour,
        is_weekend=payload.is_weekend,
        arrival_minute=payload.arrival_minute,
    )
    log_prediction(
        db,
        model_type="service_time",
        predicted_value_min=pred,
        features=features,
        counter_id=payload.counter_id,
        token_id=payload.token_id,
    )
    db.commit()
    return PredictionResultResponse(
        predicted_minutes=pred,
        model_type="service_time",
        used_ml_model=used_ml,
        features_used=features,
    )


@router.post("/waiting-time", response_model=PredictionResultResponse)
def predict_waiting_time(
    payload: WaitingTimePredictRequest,
    _: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    avg_svc, counters_open, staff_avail = live_operational_context(db)
    pred, used_ml, features = predict_waiting_time_min(
        queue_length=payload.queue_length,
        items_count=payload.items_count,
        service_type=payload.service_type,
        avg_service_time_min=payload.avg_service_time_min or avg_svc,
        counters_open=payload.counters_open or counters_open,
        staff_available=(
            payload.staff_available
            if payload.staff_available is not None
            else staff_avail
        ),
        hour=payload.hour,
        is_peak_hour=payload.is_peak_hour,
        day_of_week=payload.day_of_week,
        is_weekend=payload.is_weekend,
        arrival_minute=payload.arrival_minute,
    )
    log_prediction(
        db,
        model_type="waiting_time",
        predicted_value_min=pred,
        features=features,
        counter_id=payload.counter_id,
        token_id=payload.token_id,
    )
    db.commit()
    return PredictionResultResponse(
        predicted_minutes=pred,
        model_type="waiting_time",
        used_ml_model=used_ml,
        features_used=features,
    )


@router.get("/history", response_model=list[PredictionLogResponse])
def prediction_history(
    limit: int = Query(default=50, ge=1, le=500),
    _: User = Depends(require_roles(UserRole.STAFF, UserRole.ADMIN)),
    db: Session = Depends(get_db),
):
    rows = db.scalars(
        select(PredictionLog)
        .order_by(PredictionLog.created_at.desc())
        .limit(limit)
    ).all()
    return [PredictionLogResponse.model_validate(r) for r in rows]


@router.get("/evaluation")
def evaluation_report(_: User = Depends(get_current_user)):
    report_path = (
        Path(__file__).resolve().parents[1] / "ml" / "evaluation_report.json"
    )
    if not report_path.exists():
        raise HTTPException(
            status_code=404, detail="Model evaluation report not found."
        )
    return json.loads(report_path.read_text(encoding="utf-8"))

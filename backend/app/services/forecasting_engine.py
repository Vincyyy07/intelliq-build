import math
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import ForecastResult, Token
from app.schemas.analytics import ForecastHourItem, ForecastSummaryResponse

_HIST_DF_CACHE: pd.DataFrame | None = None


def _load_historical_dataset() -> pd.DataFrame | None:
    global _HIST_DF_CACHE
    if _HIST_DF_CACHE is not None:
        return _HIST_DF_CACHE
    dataset_path = (
        Path(__file__).resolve().parents[3] / "intelliq_queue_records.xlsx"
    )
    if not dataset_path.exists():
        return None
    df = pd.read_excel(dataset_path, skiprows=2)
    df["date"] = pd.to_datetime(df["date"])
    _HIST_DF_CACHE = df
    return df


def generate_peak_hour_forecast(
    db: Session,
    target_date: datetime | None = None,
    persist: bool = True,
) -> ForecastSummaryResponse:
    dt = target_date or datetime.now(timezone.utc)
    dow = dt.weekday()
    df = _load_historical_dataset()

    # Historical hourly arrivals per day from Excel dataset
    hist_by_hour: dict[int, float] = {h: 0.0 for h in range(24)}
    dow_by_hour: dict[int, float] = {h: 0.0 for h in range(24)}
    avg_service_min = 3.0

    if df is not None and len(df) > 0:
        avg_service_min = float(df["service_time_min"].mean())
        total_days = max(1, int(df["date"].dt.normalize().nunique()))
        all_counts = df.groupby("hour").size().to_dict()
        for h in range(24):
            hist_by_hour[h] = round(float(all_counts.get(h, 0)) / total_days, 2)

        dow_df = df[df["day_of_week"] == dow]
        if len(dow_df) > 0:
            dow_days = max(1, int(dow_df["date"].dt.normalize().nunique()))
            dow_counts = dow_df.groupby("hour").size().to_dict()
            for h in range(24):
                dow_by_hour[h] = round(float(dow_counts.get(h, 0)) / dow_days, 2)
        else:
            dow_by_hour = dict(hist_by_hour)

    # Blend with live DB token arrivals by hour if any exist
    live_tokens = db.scalars(select(Token)).all()
    live_by_hour: dict[int, int] = {h: 0 for h in range(24)}
    for t in live_tokens:
        arr = (
            t.arrival_at
            if t.arrival_at.tzinfo is not None
            else t.arrival_at.replace(tzinfo=timezone.utc)
        )
        live_by_hour[arr.hour] += 1

    raw_forecasts: list[float] = []
    for h in range(24):
        base = 0.4 * hist_by_hour[h] + 0.6 * dow_by_hour[h]
        if live_tokens:
            base = 0.85 * base + 0.15 * float(live_by_hour[h])
        raw_forecasts.append(round(max(0.0, base), 2))

    non_zero = [v for v in raw_forecasts if v > 0]
    peak_threshold = (
        sorted(non_zero)[int(len(non_zero) * 0.75)] if non_zero else 999.0
    )

    series: list[ForecastHourItem] = []
    peak_hours: list[str] = []
    for h in range(24):
        f_val = raw_forecasts[h]
        is_peak = f_val >= peak_threshold and f_val > 0
        rec_counters = max(1, int(math.ceil((f_val * avg_service_min) / 45.0)))
        label = f"{h:02d}:00"
        if is_peak:
            peak_hours.append(label)
        series.append(
            ForecastHourItem(
                hour=h,
                hour_label=label,
                historical_avg_arrivals=hist_by_hour[h],
                forecast_arrivals=f_val,
                is_peak_predicted=is_peak,
                recommended_counters=rec_counters,
            )
        )
        if persist and f_val > 0:
            db.add(
                ForecastResult(
                    target_date=dt,
                    hour_of_day=h,
                    day_of_week=dow,
                    predicted_arrivals=f_val,
                    is_peak_predicted=is_peak,
                    recommended_counters=rec_counters,
                    model_notes="Weekday + hourly historical average blend",
                )
            )
    if persist:
        db.commit()

    return ForecastSummaryResponse(
        target_date=dt.strftime("%Y-%m-%d"),
        day_of_week=dow,
        methodology="Historical hourly & weekday arrival blend (30-day dataset + live arrivals)",
        peak_hours=peak_hours,
        hourly_series=series,
    )

import math
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pandas as pd
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import (
    Appointment,
    AppointmentSlot,
    AppointmentStatus,
    ForecastResult,
    Token,
)
from app.schemas.analytics import ForecastHourItem, ForecastSummaryResponse

_HIST_DF_CACHE: pd.DataFrame | None = None

_DAY_NAMES = [
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
    "Sunday",
]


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
    local_tz = datetime.now().astimezone().tzinfo
    now_local = datetime.now(local_tz)
    if target_date is None:
        dt = now_local
    elif target_date.tzinfo is None:
        dt = target_date.replace(tzinfo=local_tz)
    else:
        dt = target_date.astimezone(local_tz)

    target_day = dt.date()
    is_today = target_day == now_local.date()
    dow = dt.weekday()
    df = _load_historical_dataset()

    # 1. Historical overall hourly & same-weekday hourly arrival averages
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

    # 2. Live DB token arrivals (normalized per day, separated from target-day live arrivals)
    live_tokens = db.scalars(select(Token)).all()
    live_target_day: dict[int, int] = {h: 0 for h in range(24)}
    live_all_counts: dict[int, int] = {h: 0 for h in range(24)}
    live_dow_counts: dict[int, int] = {h: 0 for h in range(24)}
    live_dates: set = set()
    live_dow_dates: set = set()

    for t in live_tokens:
        arr_utc = (
            t.arrival_at
            if t.arrival_at.tzinfo is not None
            else t.arrival_at.replace(tzinfo=timezone.utc)
        )
        arr_local = arr_utc.astimezone(local_tz)
        arr_date = arr_local.date()
        h = arr_local.hour
        if arr_date == target_day:
            live_target_day[h] += 1
        live_all_counts[h] += 1
        live_dates.add(arr_date)
        if arr_local.weekday() == dow:
            live_dow_counts[h] += 1
            live_dow_dates.add(arr_date)

    live_days = len(live_dates)
    live_dow_days = len(live_dow_dates)
    live_hist_weight = min(0.35, 0.05 * live_days) if live_days > 0 else 0.0

    # 3. Scheduled upcoming appointments (BOOKED / CONFIRMED) for target_day
    day_start_utc = datetime(
        target_day.year, target_day.month, target_day.day, tzinfo=local_tz
    ).astimezone(timezone.utc)
    day_end_utc = (
        datetime(target_day.year, target_day.month, target_day.day, tzinfo=local_tz)
        + timedelta(days=1)
    ).astimezone(timezone.utc)

    appt_rows = db.execute(
        select(AppointmentSlot.start_time)
        .join(Appointment, Appointment.slot_id == AppointmentSlot.id)
        .where(
            Appointment.status.in_(
                (
                    AppointmentStatus.BOOKED.value,
                    AppointmentStatus.CONFIRMED.value,
                )
            ),
            AppointmentSlot.start_time >= day_start_utc,
            AppointmentSlot.start_time < day_end_utc,
        )
    ).all()
    appts_by_hour: dict[int, int] = {h: 0 for h in range(24)}
    for (slot_start,) in appt_rows:
        st_utc = (
            slot_start
            if slot_start.tzinfo is not None
            else slot_start.replace(tzinfo=timezone.utc)
        )
        appts_by_hour[st_utc.astimezone(local_tz).hour] += 1

    # 4. Build prior per hour & compute today's live momentum factor
    priors: list[float] = []
    for h in range(24):
        hist_prior = 0.35 * hist_by_hour[h] + 0.65 * dow_by_hour[h]
        if live_hist_weight > 0:
            if live_dow_days > 0:
                live_rate = float(live_dow_counts[h]) / live_dow_days
            else:
                live_rate = float(live_all_counts[h]) / live_days
            prior = (1.0 - live_hist_weight) * hist_prior + live_hist_weight * live_rate
        else:
            prior = hist_prior
        priors.append(max(0.0, prior))

    momentum = 1.0
    if is_today and now_local.hour > 0:
        elapsed_prior = sum(priors[: now_local.hour])
        elapsed_live = sum(live_target_day[h] for h in range(now_local.hour))
        if elapsed_prior >= 3.0 and elapsed_live > 0:
            ratio = elapsed_live / elapsed_prior
            clamped = max(0.75, min(1.35, ratio))
            momentum = 0.75 + 0.25 * clamped

    # 5. Blend historical prior with live arrivals + scheduled appointments
    raw_forecasts: list[float] = []
    for h in range(24):
        prior = priors[h]
        if is_today:
            if h < now_local.hour:
                blended = 0.50 * prior + 0.50 * float(live_target_day[h])
            elif h == now_local.hour:
                elapsed_frac = max(0.25, now_local.minute / 60.0)
                pace = float(live_target_day[h]) / elapsed_frac
                blended = 0.65 * prior + 0.35 * pace
            else:
                blended = prior * momentum
        else:
            blended = prior

        blended += 0.5 * float(appts_by_hour[h])
        raw_forecasts.append(round(max(0.0, blended), 2))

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
                weekday_avg_arrivals=dow_by_hour[h],
                live_arrivals=live_target_day[h],
                scheduled_appointments=appts_by_hour[h],
                forecast_arrivals=f_val,
                is_peak_predicted=is_peak,
                recommended_counters=rec_counters,
            )
        )
        if persist and f_val > 0:
            db.add(
                ForecastResult(
                    target_date=dt.astimezone(timezone.utc),
                    hour_of_day=h,
                    day_of_week=dow,
                    predicted_arrivals=f_val,
                    is_peak_predicted=is_peak,
                    recommended_counters=rec_counters,
                    model_notes="Weekday + hourly historical average blended with live arrivals & appointments",
                )
            )
    if persist:
        db.commit()

    return ForecastSummaryResponse(
        target_date=dt.strftime("%Y-%m-%d"),
        day_of_week=dow,
        day_name=_DAY_NAMES[dow],
        methodology=(
            "Historical hourly (35%) & weekday (65%) averages blended with "
            "live arrivals, same-day pace/momentum, and scheduled appointments"
        ),
        live_tokens_used=len(live_tokens),
        peak_hours=peak_hours,
        hourly_series=series,
    )

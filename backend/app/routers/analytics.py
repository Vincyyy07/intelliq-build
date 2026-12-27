import uuid
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import require_roles
from app.models import Counter, CounterStatus, Token, TokenStatus, User, UserRole
from app.schemas.admin import AllocationRecommendation
from app.schemas.analytics import (
    AnalyticsOverviewResponse,
    BottleneckAlertResponse,
    CounterAnalyticsItem,
    ForecastSummaryResponse,
    HourlyAnalyticsItem,
    OutcomeAnalyticsItem,
)
from app.services.allocation_engine import generate_allocation_recommendations
from app.services.bottleneck_engine import (
    resolve_bottleneck_alert,
    scan_and_record_bottlenecks,
)
from app.services.forecasting_engine import generate_peak_hour_forecast
from app.services.prediction_engine import estimate_dynamic_wait_minutes
from app.services.queue_engine import ordered_active_tokens

router = APIRouter(prefix="/api/analytics", tags=["Analytics"])


def _as_utc(dt: datetime) -> datetime:
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=timezone.utc)


def _avg(values: list[float]) -> float | None:
    if not values:
        return None
    return round(sum(values) / len(values), 1)


@router.get("/overview", response_model=AnalyticsOverviewResponse)
def analytics_overview(
    days: int = Query(default=1, ge=1, le=90),
    _: User = Depends(require_roles(UserRole.STAFF, UserRole.ADMIN)),
    db: Session = Depends(get_db),
):
    now = datetime.now(timezone.utc)
    start = (now - timedelta(days=days - 1)).replace(
        hour=0, minute=0, second=0, microsecond=0
    )

    all_tokens = db.scalars(select(Token)).all()
    window_tokens = [t for t in all_tokens if _as_utc(t.arrival_at) >= start]

    actual_waits = [
        max(0.0, (_as_utc(t.billing_at) - _as_utc(t.arrival_at)).total_seconds() / 60.0)
        for t in window_tokens
        if t.billing_at is not None
    ]

    counters = db.scalars(select(Counter).order_by(Counter.number.asc())).all()
    counter_items: list[CounterAnalyticsItem] = []
    for c in counters:
        q = ordered_active_tokens(db, c.id)
        busy_sec = 0.0
        for t in all_tokens:
            if t.counter_id != c.id or t.billing_at is None:
                continue
            b_at = max(_as_utc(t.billing_at), start)
            c_at = min(_as_utc(t.completed_at) if t.completed_at else now, now)
            if c_at > b_at:
                busy_sec += (c_at - b_at).total_seconds()
        denom_sec = max(1.0, (now - max(start, _as_utc(c.created_at))).total_seconds())
        util = min(100, int(round((busy_sec / denom_sec) * 100)))
        est = estimate_dynamic_wait_minutes(
            db, c, q, items_count=1, service_type=c.service_type
        )
        counter_items.append(
            CounterAnalyticsItem(
                id=c.id,
                name=f"Counter {c.number}",
                status=c.status,
                queue=sum(1 for t in q if t.status != TokenStatus.BILLING.value),
                utilization=util,
                estimated_wait_min=est,
            )
        )

    hours: list[HourlyAnalyticsItem] = []
    for h in range(24):
        items = [t for t in window_tokens if _as_utc(t.arrival_at).hour == h]
        hours.append(
            HourlyAnalyticsItem(
                hour=f"{h:02d}:00",
                arrivals=len(items),
                predicted=_avg([float(t.entry_wait_min) for t in items]),
                actual=_avg(
                    [
                        max(
                            0.0,
                            (_as_utc(t.billing_at) - _as_utc(t.arrival_at)).total_seconds()
                            / 60.0,
                        )
                        for t in items
                        if t.billing_at is not None
                    ]
                ),
            )
        )

    completed_count = sum(
        1
        for t in all_tokens
        if t.status == TokenStatus.SERVED.value
        and t.completed_at is not None
        and _as_utc(t.completed_at) >= start
    )
    missed_count = sum(
        1
        for t in all_tokens
        if t.status == TokenStatus.MISSED.value
        and t.completed_at is not None
        and _as_utc(t.completed_at) >= start
    )

    return AnalyticsOverviewResponse(
        customers=len({t.customer_id for t in window_tokens}),
        waiting=sum(
            1
            for t in all_tokens
            if t.status in (TokenStatus.WAITING.value, TokenStatus.CALLED.value)
        ),
        billing=sum(1 for t in all_tokens if t.status == TokenStatus.BILLING.value),
        completed=completed_count,
        missed=missed_count,
        active=sum(1 for c in counters if c.status == CounterStatus.ACTIVE.value),
        predicted=_avg([float(t.entry_wait_min) for t in window_tokens]),
        actual=_avg(actual_waits),
        counters=counter_items,
        hours=hours,
        outcomes=[
            OutcomeAnalyticsItem(name="Completed", value=completed_count),
            OutcomeAnalyticsItem(name="Missed", value=missed_count),
        ],
        count=len(window_tokens),
    )


@router.get("/queue", response_model=list[CounterAnalyticsItem])
def analytics_queue(
    _: User = Depends(require_roles(UserRole.STAFF, UserRole.ADMIN)),
    db: Session = Depends(get_db),
):
    return analytics_overview(days=1, _=_, db=db).counters


def _parse_target_date(target_date: str | None) -> datetime | None:
    if not target_date:
        return None
    try:
        return datetime.strptime(target_date.strip(), "%Y-%m-%d")
    except ValueError as exc:
        raise HTTPException(
            status_code=400, detail="target_date must be in YYYY-MM-DD format."
        ) from exc


@router.get("/peak-hours", response_model=ForecastSummaryResponse)
def analytics_peak_hours(
    target_date: str | None = Query(default=None),
    _: User = Depends(require_roles(UserRole.STAFF, UserRole.ADMIN)),
    db: Session = Depends(get_db),
):
    return generate_peak_hour_forecast(
        db, target_date=_parse_target_date(target_date), persist=False
    )


@router.get("/forecasts", response_model=ForecastSummaryResponse)
def analytics_forecasts(
    target_date: str | None = Query(default=None),
    _: User = Depends(require_roles(UserRole.STAFF, UserRole.ADMIN)),
    db: Session = Depends(get_db),
):
    return generate_peak_hour_forecast(
        db, target_date=_parse_target_date(target_date), persist=True
    )


@router.get("/bottlenecks", response_model=list[BottleneckAlertResponse])
def analytics_bottlenecks(
    _: User = Depends(require_roles(UserRole.STAFF, UserRole.ADMIN)),
    db: Session = Depends(get_db),
):
    alerts = scan_and_record_bottlenecks(db)
    return [BottleneckAlertResponse.model_validate(a) for a in alerts]


@router.post(
    "/bottlenecks/{alert_id}/resolve", response_model=BottleneckAlertResponse
)
def resolve_bottleneck(
    alert_id: uuid.UUID,
    actor: User = Depends(require_roles(UserRole.STAFF, UserRole.ADMIN)),
    db: Session = Depends(get_db),
):
    alert = resolve_bottleneck_alert(db, actor, alert_id)
    return BottleneckAlertResponse.model_validate(alert)


@router.get(
    "/allocation-recommendations", response_model=list[AllocationRecommendation]
)
def analytics_allocation(
    _: User = Depends(require_roles(UserRole.ADMIN)),
    db: Session = Depends(get_db),
):
    return generate_allocation_recommendations(db)

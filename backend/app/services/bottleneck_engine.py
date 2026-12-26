import uuid
from datetime import datetime, timezone

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import (
    BottleneckAlert,
    Counter,
    CounterStatus,
    Notification,
    TokenStatus,
    User,
    UserRole,
)
from app.services.auth_service import record_audit
from app.services.prediction_engine import estimate_dynamic_wait_minutes
from app.services.queue_engine import ordered_active_tokens

QUEUE_LENGTH_THRESHOLD = 4
WAIT_TIME_THRESHOLD_MIN = 10
SERVICE_OVERAGE_MULTIPLIER = 1.75


def _create_alert_if_new(
    db: Session,
    counter_id: uuid.UUID | None,
    severity: str,
    reason_code: str,
    message: str,
    recommendation: str,
) -> BottleneckAlert | None:
    existing = db.scalar(
        select(BottleneckAlert).where(
            BottleneckAlert.counter_id == counter_id,
            BottleneckAlert.reason_code == reason_code,
            BottleneckAlert.is_resolved.is_(False),
        )
    )
    if existing is not None:
        return None
    alert = BottleneckAlert(
        counter_id=counter_id,
        severity=severity,
        reason_code=reason_code,
        message=message,
        recommendation=recommendation,
        is_resolved=False,
    )
    db.add(alert)
    return alert


def scan_and_record_bottlenecks(db: Session) -> list[BottleneckAlert]:
    """Detect operational bottlenecks and persist alerts for admins & staff."""
    counters = db.scalars(select(Counter).order_by(Counter.number.asc())).all()
    now = datetime.now(timezone.utc)
    created_alerts: list[BottleneckAlert] = []
    high_demand = False

    for c in counters:
        queue = ordered_active_tokens(db, c.id)
        est_wait = (
            estimate_dynamic_wait_minutes(
                db, c, queue, items_count=1, service_type=c.service_type
            )
            or 0
        )

        if len(queue) >= QUEUE_LENGTH_THRESHOLD:
            high_demand = True
            a = _create_alert_if_new(
                db,
                c.id,
                "HIGH",
                "EXCESSIVE_QUEUE_LENGTH",
                f"{c.name} has {len(queue)} active customers in queue.",
                "Open an additional counter or redirect new customers.",
            )
            if a:
                created_alerts.append(a)

        if est_wait >= WAIT_TIME_THRESHOLD_MIN:
            high_demand = True
            a = _create_alert_if_new(
                db,
                c.id,
                "HIGH",
                "HIGH_PREDICTED_WAIT",
                f"{c.name} predicted wait reached {est_wait} min.",
                "Reallocate available staff or recommend alternative counters.",
            )
            if a:
                created_alerts.append(a)

        if c.status == CounterStatus.ACTIVE.value and len(queue) > 0 and c.staff_id is None:
            a = _create_alert_if_new(
                db,
                c.id,
                "CRITICAL",
                "UNSTAFFED_ACTIVE_COUNTER",
                f"{c.name} has {len(queue)} waiting customers but no assigned staff.",
                "Assign an available staff member immediately.",
            )
            if a:
                created_alerts.append(a)

        for tok in queue:
            if tok.status == TokenStatus.BILLING.value and tok.billing_at is not None:
                b_at = (
                    tok.billing_at
                    if tok.billing_at.tzinfo is not None
                    else tok.billing_at.replace(tzinfo=timezone.utc)
                )
                elapsed_min = (now - b_at).total_seconds() / 60.0
                expected_min = max(1.0, float(tok.predicted_service_min or 3.0))
                if elapsed_min > expected_min * SERVICE_OVERAGE_MULTIPLIER:
                    a = _create_alert_if_new(
                        db,
                        c.id,
                        "WARNING",
                        "LONG_SERVICE_DURATION",
                        f"Token {tok.number} at {c.name} has been billing for {elapsed_min:.1f} min (expected {expected_min:.1f} min).",
                        "Review checkout bottleneck or assist staff at this counter.",
                    )
                    if a:
                        created_alerts.append(a)

    if high_demand:
        paused_counters = [c for c in counters if c.status == CounterStatus.PAUSED.value]
        for pc in paused_counters:
            a = _create_alert_if_new(
                db,
                pc.id,
                "WARNING",
                "PAUSED_DURING_HIGH_DEMAND",
                f"{pc.name} is paused while other counters are experiencing high demand.",
                f"Resume {pc.name} to relieve queue pressure.",
            )
            if a:
                created_alerts.append(a)

    if created_alerts:
        admins = db.scalars(
            select(User).where(User.role == UserRole.ADMIN.value, User.is_active.is_(True))
        ).all()
        for alert in created_alerts:
            for adm in admins:
                db.add(
                    Notification(
                        user_id=adm.id,
                        kind="paused" if "PAUSED" in alert.reason_code else "estimate",
                        title=f"Bottleneck: {alert.reason_code.replace('_', ' ').title()}",
                        body=alert.message,
                    )
                )
        db.commit()

    return list(
        db.scalars(
            select(BottleneckAlert).order_by(
                BottleneckAlert.is_resolved.asc(), BottleneckAlert.created_at.desc()
            )
        ).all()
    )


def resolve_bottleneck_alert(
    db: Session, actor: User, alert_id: uuid.UUID
) -> BottleneckAlert:
    alert = db.get(BottleneckAlert, alert_id)
    if alert is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Bottleneck alert not found.",
        )
    alert.is_resolved = True
    alert.resolved_at = datetime.now(timezone.utc)
    record_audit(
        db, actor.id, "BOTTLENECK_RESOLVED", "bottleneck_alert", str(alert.id)
    )
    db.commit()
    db.refresh(alert)
    return alert

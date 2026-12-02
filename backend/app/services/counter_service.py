import hashlib
import hmac
import json
import uuid
from datetime import datetime, timezone

from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models import (
    Counter,
    CounterStatus,
    Notification,
    QueueEvent,
    StaffAssignment,
    Token,
    TokenStatus,
    User,
    UserRole,
)
from app.schemas.counter import (
    CounterCreateRequest,
    CounterResponse,
    CounterUpdateRequest,
)
from app.services.auth_service import record_audit
from app.services.notification_engine import broadcast_queue_update

ACTIVE_TOKEN_STATUSES = (
    TokenStatus.WAITING.value,
    TokenStatus.CALLED.value,
    TokenStatus.BILLING.value,
)


def sign_qr_payload(counter: Counter) -> str:
    settings = get_settings()
    msg = f"{counter.id}:{counter.qr_secret_version}".encode("utf-8")
    sig = hmac.new(
        settings.JWT_SECRET_KEY.encode("utf-8"), msg, hashlib.sha256
    ).hexdigest()[:16]
    return json.dumps(
        {
            "type": "intelliq.counter",
            "version": 1,
            "counterId": str(counter.id),
            "sig": sig,
        }
    )


def verify_qr_signature(counter: Counter, sig: str | None) -> bool:
    if not sig:
        return False
    expected = json.loads(sign_qr_payload(counter))["sig"]
    return hmac.compare_digest(expected, sig)


def _counter_to_response(db: Session, counter: Counter) -> CounterResponse:
    q_len = (
        db.scalar(
            select(func.count(Token.id)).where(
                Token.counter_id == counter.id,
                Token.status.in_(ACTIVE_TOKEN_STATUSES),
            )
        )
        or 0
    )
    return CounterResponse(
        id=counter.id,
        number=counter.number,
        name=counter.name,
        service_type=counter.service_type,
        status=counter.status,
        staff_id=counter.staff_id,
        next_sequence=counter.next_sequence,
        created_at=counter.created_at,
        updated_at=counter.updated_at,
        active_queue_length=int(q_len),
    )


def list_counters(db: Session) -> list[CounterResponse]:
    counters = db.scalars(select(Counter).order_by(Counter.number.asc())).all()
    return [_counter_to_response(db, c) for c in counters]


def get_counter_by_id(db: Session, counter_id: uuid.UUID) -> CounterResponse:
    counter = db.get(Counter, counter_id)
    if counter is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Counter not found."
        )
    return _counter_to_response(db, counter)


def create_counter(
    db: Session, admin_user: User, data: CounterCreateRequest
) -> CounterResponse:
    name_clean = data.name.strip()
    existing = db.scalar(
        select(Counter).where(func.lower(Counter.name) == name_clean.lower())
    )
    if existing is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A counter already uses this name.",
        )

    max_num = db.scalar(select(func.max(Counter.number))) or 0
    counter = Counter(
        number=max_num + 1,
        name=name_clean,
        service_type=data.service_type.strip().lower(),
        status=CounterStatus.ACTIVE.value,
    )
    db.add(counter)
    db.flush()
    record_audit(db, admin_user.id, "COUNTER_CREATED", "counter", str(counter.id))
    db.add(
        QueueEvent(
            event_type="COUNTER_CREATED",
            actor_id=admin_user.id,
            counter_id=counter.id,
        )
    )
    db.commit()
    db.refresh(counter)
    return _counter_to_response(db, counter)


def update_counter(
    db: Session,
    admin_user: User,
    counter_id: uuid.UUID,
    data: CounterUpdateRequest,
) -> CounterResponse:
    counter = db.get(Counter, counter_id)
    if counter is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Counter not found."
        )

    if data.name is not None:
        name_clean = data.name.strip()
        dup = db.scalar(
            select(Counter).where(
                func.lower(Counter.name) == name_clean.lower(),
                Counter.id != counter_id,
            )
        )
        if dup is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="A counter already uses this name.",
            )
        counter.name = name_clean

    if data.service_type is not None:
        counter.service_type = data.service_type.strip().lower()

    if data.status is not None:
        allowed_statuses = {s.value for s in CounterStatus}
        if data.status not in allowed_statuses:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Invalid counter status. Allowed: {sorted(allowed_statuses)}",
            )
        counter.status = data.status

    record_audit(db, admin_user.id, "COUNTER_EDITED", "counter", str(counter.id))
    db.commit()
    db.refresh(counter)
    return _counter_to_response(db, counter)


def set_counter_status(
    db: Session,
    actor: User,
    counter_id: uuid.UUID,
    target_status: CounterStatus,
) -> CounterResponse:
    counter = db.get(Counter, counter_id)
    if counter is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Counter not found."
        )
    if actor.role == UserRole.STAFF.value and counter.staff_id != actor.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This counter is not assigned to you.",
        )

    if counter.status != target_status.value:
        counter.status = target_status.value
        active_tokens = db.scalars(
            select(Token).where(
                Token.counter_id == counter.id,
                Token.status.in_(ACTIVE_TOKEN_STATUSES),
            )
        ).all()
        kind = "paused" if target_status == CounterStatus.PAUSED else "resumed"
        title = (
            "Your counter is paused"
            if target_status == CounterStatus.PAUSED
            else "Your counter has reopened"
        )
        body = (
            "Your place is saved. Estimates resume when the counter reopens."
            if target_status == CounterStatus.PAUSED
            else "Your queue is moving again. View your updated estimate."
        )
        for tok in active_tokens:
            db.add(
                Notification(
                    user_id=tok.customer_id,
                    token_id=tok.id,
                    kind=kind,
                    title=title,
                    body=body,
                )
            )
        db.add(
            QueueEvent(
                event_type=f"COUNTER_{target_status.value}",
                actor_id=actor.id,
                counter_id=counter.id,
            )
        )
        record_audit(
            db, actor.id, f"COUNTER_{target_status.value}", "counter", str(counter.id)
        )
        db.commit()
        db.refresh(counter)
        broadcast_queue_update(f"COUNTER_{target_status.value}", counter.id)
    return _counter_to_response(db, counter)


def assign_staff_to_counter(
    db: Session,
    admin_user: User,
    counter_id: uuid.UUID,
    staff_id: uuid.UUID | None,
) -> CounterResponse:
    counter = db.get(Counter, counter_id)
    if counter is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Counter not found."
        )

    now = datetime.now(timezone.utc)

    # Close existing active assignment on this counter
    prev_assignments = db.scalars(
        select(StaffAssignment).where(
            StaffAssignment.counter_id == counter_id,
            StaffAssignment.is_active.is_(True),
        )
    ).all()
    for a in prev_assignments:
        a.is_active = False
        a.unassigned_at = now

    if staff_id is None:
        counter.staff_id = None
    else:
        staff_user = db.get(User, staff_id)
        if staff_user is None or staff_user.role != UserRole.STAFF.value:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Staff account not found.",
            )
        if not staff_user.is_active or (
            staff_user.staff_profile and not staff_user.staff_profile.is_available
        ):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Staff member is inactive or unavailable.",
            )

        # Unassign staff from any other counter they currently hold
        other_counters = db.scalars(
            select(Counter).where(Counter.staff_id == staff_id)
        ).all()
        for oc in other_counters:
            oc.staff_id = None
        other_assignments = db.scalars(
            select(StaffAssignment).where(
                StaffAssignment.staff_id == staff_id,
                StaffAssignment.is_active.is_(True),
            )
        ).all()
        for oa in other_assignments:
            oa.is_active = False
            oa.unassigned_at = now

        counter.staff_id = staff_id
        db.add(
            StaffAssignment(
                staff_id=staff_id,
                counter_id=counter.id,
                assigned_by=admin_user.id,
                is_active=True,
            )
        )

    record_audit(
        db,
        admin_user.id,
        "STAFF_ASSIGNED",
        "counter",
        str(counter.id),
        {"staff_id": str(staff_id) if staff_id else None},
    )
    db.commit()
    db.refresh(counter)
    return _counter_to_response(db, counter)


def delete_counter(db: Session, admin_user: User, counter_id: uuid.UUID) -> None:
    counter = db.get(Counter, counter_id)
    if counter is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Counter not found."
        )
    active_count = (
        db.scalar(
            select(func.count(Token.id)).where(
                Token.counter_id == counter_id,
                Token.status.in_(ACTIVE_TOKEN_STATUSES),
            )
        )
        or 0
    )
    if active_count > 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This counter has an active queue. Pause it first and finish existing visits.",
        )
    history_count = (
        db.scalar(select(func.count(Token.id)).where(Token.counter_id == counter_id))
        or 0
    )
    if history_count > 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This counter has visit history. Set it to PAUSED or OFFLINE instead.",
        )

    record_audit(db, admin_user.id, "COUNTER_REMOVED", "counter", str(counter_id))
    db.delete(counter)
    db.commit()

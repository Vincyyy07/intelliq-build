import uuid
from datetime import datetime, timedelta, timezone

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import (
    Appointment,
    AppointmentSlot,
    AppointmentStatus,
    Counter,
    CounterStatus,
    Notification,
    User,
    UserRole,
)
from app.schemas.appointment import (
    AppointmentCreateRequest,
    AppointmentResponse,
    AppointmentSlotCreateRequest,
    AppointmentSlotResponse,
    AppointmentUpdateRequest,
)
from app.schemas.queue import TokenCreateRequest, TokenResponse
from app.services.auth_service import record_audit
from app.services.notification_engine import push_ws_notification
from app.services.queue_engine import generate_token


def _as_utc(dt: datetime) -> datetime:
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=timezone.utc)


def _slot_to_response(slot: AppointmentSlot) -> AppointmentSlotResponse:
    return AppointmentSlotResponse(
        id=slot.id,
        counter_id=slot.counter_id,
        service_type=slot.service_type,
        start_time=_as_utc(slot.start_time),
        end_time=_as_utc(slot.end_time),
        capacity=slot.capacity,
        booked_count=slot.booked_count,
        remaining_capacity=max(0, slot.capacity - slot.booked_count),
        status=slot.status,
        created_at=_as_utc(slot.created_at),
    )


def create_appointment_slot(
    db: Session, admin_user: User, data: AppointmentSlotCreateRequest
) -> AppointmentSlotResponse:
    start = _as_utc(data.start_time)
    end = _as_utc(data.end_time)
    if end <= start:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Slot end_time must be after start_time.",
        )
    if data.counter_id is not None and db.get(Counter, data.counter_id) is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Counter not found."
        )

    slot = AppointmentSlot(
        counter_id=data.counter_id,
        service_type=data.service_type.strip().lower(),
        start_time=start,
        end_time=end,
        capacity=data.capacity,
        booked_count=0,
        status="OPEN",
    )
    db.add(slot)
    db.flush()
    record_audit(db, admin_user.id, "APPOINTMENT_SLOT_CREATED", "slot", str(slot.id))
    db.commit()
    db.refresh(slot)
    return _slot_to_response(slot)


def ensure_upcoming_slots(db: Session, days: int = 7) -> int:
    """Ensure hourly appointment slots exist for today and the next `days - 1` days."""
    counters = db.scalars(
        select(Counter)
        .where(Counter.status == CounterStatus.ACTIVE.value)
        .order_by(Counter.number.asc())
    ).all()
    if not counters:
        counters = db.scalars(select(Counter).order_by(Counter.number.asc())).all()
    if not counters:
        return 0

    local_tz = datetime.now().astimezone().tzinfo
    local_today = datetime.now(local_tz).replace(
        hour=0, minute=0, second=0, microsecond=0
    )

    created = 0
    for day_offset in range(days):
        day_base = local_today + timedelta(days=day_offset)
        day_start_utc = day_base.astimezone(timezone.utc)
        day_end_utc = (day_base + timedelta(days=1)).astimezone(timezone.utc)
        existing_for_day = db.scalar(
            select(AppointmentSlot.id)
            .where(
                AppointmentSlot.start_time >= day_start_utc,
                AppointmentSlot.start_time < day_end_utc,
            )
            .limit(1)
        )
        if existing_for_day is not None:
            continue

        for idx, hour in enumerate(range(10, 22)):
            counter = counters[idx % len(counters)]
            start_utc = day_base.replace(hour=hour).astimezone(timezone.utc)
            end_utc = day_base.replace(hour=hour + 1).astimezone(timezone.utc)
            db.add(
                AppointmentSlot(
                    counter_id=counter.id,
                    service_type=counter.service_type,
                    start_time=start_utc,
                    end_time=end_utc,
                    capacity=5,
                    booked_count=0,
                    status="OPEN",
                )
            )
            created += 1

    if created > 0:
        db.commit()
    return created


def list_appointment_slots(
    db: Session, include_full: bool = False
) -> list[AppointmentSlotResponse]:
    ensure_upcoming_slots(db, days=7)
    local_tz = datetime.now().astimezone().tzinfo
    local_today_utc = (
        datetime.now(local_tz)
        .replace(hour=0, minute=0, second=0, microsecond=0)
        .astimezone(timezone.utc)
    )
    slots = db.scalars(
        select(AppointmentSlot)
        .where(AppointmentSlot.end_time >= local_today_utc)
        .order_by(AppointmentSlot.start_time.asc())
    ).all()
    if not include_full:
        now_utc = datetime.now(timezone.utc)
        slots = [
            s
            for s in slots
            if s.status == "OPEN"
            and s.booked_count < s.capacity
            and _as_utc(s.end_time) > now_utc
        ]
    return [_slot_to_response(s) for s in slots]


def update_slot_status(
    db: Session, admin_user: User, slot_id: uuid.UUID, status_value: str
) -> AppointmentSlotResponse:
    slot = db.get(AppointmentSlot, slot_id)
    if slot is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Appointment slot not found."
        )
    slot.status = status_value
    record_audit(
        db,
        admin_user.id,
        "APPOINTMENT_SLOT_UPDATED",
        "slot",
        str(slot.id),
        {"status": status_value},
    )
    db.commit()
    db.refresh(slot)
    return _slot_to_response(slot)


def enrich_appointments(
    db: Session, appointments: list[Appointment]
) -> list[AppointmentResponse]:
    if not appointments:
        return []
    user_ids = {a.customer_id for a in appointments}
    slot_ids = {a.slot_id for a in appointments}
    counter_ids = {a.counter_id for a in appointments if a.counter_id is not None}

    users = {
        u.id: u
        for u in db.scalars(select(User).where(User.id.in_(user_ids))).all()
    }
    slots = {
        s.id: s
        for s in db.scalars(
            select(AppointmentSlot).where(AppointmentSlot.id.in_(slot_ids))
        ).all()
    }
    for s in slots.values():
        if s.counter_id is not None:
            counter_ids.add(s.counter_id)
    counters = (
        {
            c.id: c
            for c in db.scalars(
                select(Counter).where(Counter.id.in_(counter_ids))
            ).all()
        }
        if counter_ids
        else {}
    )

    out: list[AppointmentResponse] = []
    for a in appointments:
        resp = AppointmentResponse.model_validate(a)
        u = users.get(a.customer_id)
        s = slots.get(a.slot_id)
        cid = a.counter_id or (s.counter_id if s else None)
        c = counters.get(cid) if cid else None
        if u is not None:
            resp.customer_name = u.name
            resp.customer_email = u.email
        if s is not None:
            resp.slot_start_time = _as_utc(s.start_time)
            resp.slot_end_time = _as_utc(s.end_time)
            resp.service_type = s.service_type
        if c is not None:
            resp.counter_name = c.name
            resp.counter_number = c.number
        out.append(resp)
    return out


def book_appointment(
    db: Session, customer: User, data: AppointmentCreateRequest
) -> Appointment:
    stmt = select(AppointmentSlot).where(AppointmentSlot.id == data.slot_id)
    if db.bind and db.bind.dialect.name == "postgresql":
        stmt = stmt.with_for_update()
    slot = db.scalar(stmt)

    if slot is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Appointment slot not found.",
        )
    if slot.status != "OPEN" or slot.booked_count >= slot.capacity:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This appointment slot is full or closed.",
        )
    if _as_utc(slot.end_time) <= datetime.now(timezone.utc):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot book an expired appointment slot.",
        )

    # Duplicate booking prevention
    existing = db.scalar(
        select(Appointment).where(
            Appointment.customer_id == customer.id,
            Appointment.slot_id == slot.id,
            Appointment.status.in_(
                (
                    AppointmentStatus.BOOKED.value,
                    AppointmentStatus.CONFIRMED.value,
                    AppointmentStatus.CHECKED_IN.value,
                )
            ),
        )
    )
    if existing is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="You already have a booking for this slot.",
        )

    slot.booked_count += 1
    appt = Appointment(
        slot_id=slot.id,
        customer_id=customer.id,
        counter_id=slot.counter_id,
        product_count=data.product_count,
        priority_category=data.priority_category.upper(),
        status=AppointmentStatus.BOOKED.value,
        notes=data.notes,
    )
    db.add(appt)
    db.flush()

    title = "Appointment confirmed"
    body = f"Your appointment is booked for {slot.start_time.strftime('%Y-%m-%d %H:%M UTC')}."
    db.add(Notification(user_id=customer.id, kind="created", title=title, body=body))
    record_audit(db, customer.id, "APPOINTMENT_BOOKED", "appointment", str(appt.id))
    db.commit()
    db.refresh(appt)
    push_ws_notification(customer.id, "created", title, body)
    return appt


def update_appointment(
    db: Session,
    actor: User,
    appointment_id: uuid.UUID,
    data: AppointmentUpdateRequest,
) -> Appointment:
    appt = db.get(Appointment, appointment_id)
    if appt is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Appointment not found."
        )
    if actor.role == UserRole.CUSTOMER.value and appt.customer_id != actor.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You can only modify your own appointments.",
        )
    if appt.status not in (
        AppointmentStatus.BOOKED.value,
        AppointmentStatus.CONFIRMED.value,
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only BOOKED or CONFIRMED appointments can be modified.",
        )

    if data.slot_id is not None and data.slot_id != appt.slot_id:
        old_slot = db.get(AppointmentSlot, appt.slot_id)
        new_slot = db.get(AppointmentSlot, data.slot_id)
        if new_slot is None or new_slot.booked_count >= new_slot.capacity:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Target appointment slot is unavailable.",
            )
        if old_slot and old_slot.booked_count > 0:
            old_slot.booked_count -= 1
        new_slot.booked_count += 1
        appt.slot_id = new_slot.id
        appt.counter_id = new_slot.counter_id

    if data.counter_id is not None and actor.role in (
        UserRole.STAFF.value,
        UserRole.ADMIN.value,
    ):
        if db.get(Counter, data.counter_id) is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Counter not found."
            )
        appt.counter_id = data.counter_id

    if data.product_count is not None:
        appt.product_count = data.product_count
    if data.notes is not None:
        appt.notes = data.notes

    record_audit(db, actor.id, "APPOINTMENT_UPDATED", "appointment", str(appt.id))
    db.commit()
    db.refresh(appt)
    return appt


def accept_appointment(
    db: Session, actor: User, appointment_id: uuid.UUID
) -> Appointment:
    appt = db.get(Appointment, appointment_id)
    if appt is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Appointment not found."
        )
    if appt.status != AppointmentStatus.BOOKED.value:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Only BOOKED appointments can be accepted (currently {appt.status}).",
        )
    appt.status = AppointmentStatus.CONFIRMED.value
    slot = db.get(AppointmentSlot, appt.slot_id)
    when = (
        slot.start_time.strftime("%Y-%m-%d %H:%M UTC")
        if slot is not None
        else "your scheduled time"
    )
    title = "Appointment accepted"
    body = f"Your appointment for {when} has been accepted by {actor.name}."
    db.add(
        Notification(user_id=appt.customer_id, kind="confirmed", title=title, body=body)
    )
    record_audit(db, actor.id, "APPOINTMENT_ACCEPTED", "appointment", str(appt.id))
    db.commit()
    db.refresh(appt)
    push_ws_notification(appt.customer_id, "confirmed", title, body)
    return appt


def complete_appointment(
    db: Session, actor: User, appointment_id: uuid.UUID
) -> Appointment:
    appt = db.get(Appointment, appointment_id)
    if appt is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Appointment not found."
        )
    if appt.status not in (
        AppointmentStatus.BOOKED.value,
        AppointmentStatus.CONFIRMED.value,
        AppointmentStatus.CHECKED_IN.value,
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Appointment is {appt.status} and cannot be completed.",
        )
    appt.status = AppointmentStatus.COMPLETED.value
    title = "Appointment completed"
    body = "Your appointment has been marked completed."
    db.add(
        Notification(user_id=appt.customer_id, kind="completed", title=title, body=body)
    )
    record_audit(db, actor.id, "APPOINTMENT_COMPLETED", "appointment", str(appt.id))
    db.commit()
    db.refresh(appt)
    push_ws_notification(appt.customer_id, "completed", title, body)
    return appt


def staff_check_in_appointment(
    db: Session,
    actor: User,
    appointment_id: uuid.UUID,
    now: datetime | None = None,
) -> TokenResponse:
    appt = db.get(Appointment, appointment_id)
    if appt is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Appointment not found."
        )
    customer = db.get(User, appt.customer_id)
    if customer is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Customer not found."
        )
    if appt.status not in (
        AppointmentStatus.BOOKED.value,
        AppointmentStatus.CONFIRMED.value,
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Appointment is {appt.status} and cannot be checked in.",
        )

    slot = db.get(AppointmentSlot, appt.slot_id)
    if slot is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Appointment slot missing."
        )

    current = now or datetime.now(timezone.utc)
    counter_id = appt.counter_id
    if counter_id is None:
        active_counter = db.scalar(
            select(Counter)
            .where(Counter.status == CounterStatus.ACTIVE.value)
            .order_by(Counter.number.asc())
        )
        if active_counter is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="No active counters available for check-in.",
            )
        counter_id = active_counter.id

    token_resp = generate_token(
        db,
        customer,
        TokenCreateRequest(
            counter_id=counter_id,
            customer_name=customer.name,
            product_count=appt.product_count,
            service_type=slot.service_type,
            priority_category=appt.priority_category,
            is_virtual=False,
        ),
    )
    appt.status = AppointmentStatus.CHECKED_IN.value
    appt.checked_in_at = current
    appt.token_id = token_resp.id
    record_audit(db, actor.id, "APPOINTMENT_STAFF_CHECKED_IN", "appointment", str(appt.id))
    db.commit()
    return token_resp


def cancel_appointment(
    db: Session, actor: User, appointment_id: uuid.UUID
) -> Appointment:
    appt = db.get(Appointment, appointment_id)
    if appt is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Appointment not found."
        )
    if actor.role == UserRole.CUSTOMER.value and appt.customer_id != actor.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You can only cancel your own appointments.",
        )
    if appt.status not in (
        AppointmentStatus.BOOKED.value,
        AppointmentStatus.CONFIRMED.value,
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only BOOKED or CONFIRMED appointments can be cancelled.",
        )

    slot = db.get(AppointmentSlot, appt.slot_id)
    if slot and slot.booked_count > 0:
        slot.booked_count -= 1
    appt.status = AppointmentStatus.CANCELLED.value

    is_staff_or_admin = actor.role in (UserRole.STAFF.value, UserRole.ADMIN.value)
    title = "Appointment declined" if is_staff_or_admin else "Appointment cancelled"
    body = (
        f"Your appointment was declined/cancelled by {actor.name}."
        if is_staff_or_admin
        else "Your appointment has been cancelled."
    )
    db.add(
        Notification(user_id=appt.customer_id, kind="cancelled", title=title, body=body)
    )
    record_audit(db, actor.id, "APPOINTMENT_CANCELLED", "appointment", str(appt.id))
    db.commit()
    db.refresh(appt)
    push_ws_notification(appt.customer_id, "cancelled", title, body)
    return appt


def check_in_appointment(
    db: Session,
    customer: User,
    appointment_id: uuid.UUID,
    now: datetime | None = None,
) -> TokenResponse:
    appt = db.get(Appointment, appointment_id)
    if appt is None or appt.customer_id != customer.id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Appointment not found."
        )
    if appt.status not in (
        AppointmentStatus.BOOKED.value,
        AppointmentStatus.CONFIRMED.value,
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Appointment is {appt.status} and cannot be checked in.",
        )

    slot = db.get(AppointmentSlot, appt.slot_id)
    if slot is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Appointment slot missing."
        )

    current = now or datetime.now(timezone.utc)
    window_open = _as_utc(slot.start_time) - timedelta(minutes=30)
    window_close = _as_utc(slot.end_time)

    if current > window_close:
        appt.status = AppointmentStatus.EXPIRED.value
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Check-in window has expired for this appointment.",
        )
    if current < window_open:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Check-in opens 30 minutes before the appointment start time.",
        )

    counter_id = appt.counter_id
    if counter_id is None:
        active_counter = db.scalar(
            select(Counter)
            .where(Counter.status == CounterStatus.ACTIVE.value)
            .order_by(Counter.number.asc())
        )
        if active_counter is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="No active counters available for check-in.",
            )
        counter_id = active_counter.id

    token_resp = generate_token(
        db,
        customer,
        TokenCreateRequest(
            counter_id=counter_id,
            customer_name=customer.name,
            product_count=appt.product_count,
            service_type=slot.service_type,
            priority_category=appt.priority_category,
            is_virtual=False,
        ),
    )
    appt.status = AppointmentStatus.CHECKED_IN.value
    appt.checked_in_at = current
    appt.token_id = token_resp.id
    db.commit()
    return token_resp

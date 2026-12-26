import uuid

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import get_current_user, require_roles
from app.models import Appointment, User, UserRole
from app.schemas.appointment import (
    AppointmentCreateRequest,
    AppointmentResponse,
    AppointmentSlotCreateRequest,
    AppointmentSlotResponse,
    AppointmentSlotStatusRequest,
    AppointmentUpdateRequest,
)
from app.schemas.queue import TokenResponse
from app.services.appointment_engine import (
    accept_appointment,
    book_appointment,
    cancel_appointment,
    check_in_appointment,
    complete_appointment,
    create_appointment_slot,
    enrich_appointments,
    list_appointment_slots,
    staff_check_in_appointment,
    update_appointment,
    update_slot_status,
)

router = APIRouter(prefix="/api/appointments", tags=["Appointments"])


@router.get("/slots", response_model=list[AppointmentSlotResponse])
def get_slots(
    include_full: bool = Query(default=False),
    _: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return list_appointment_slots(db, include_full=include_full)


@router.post("/slots", response_model=AppointmentSlotResponse, status_code=201)
def create_slot(
    payload: AppointmentSlotCreateRequest,
    admin_user: User = Depends(require_roles(UserRole.ADMIN)),
    db: Session = Depends(get_db),
):
    return create_appointment_slot(db, admin_user, payload)


@router.patch("/slots/{slot_id}", response_model=AppointmentSlotResponse)
def patch_slot_status(
    slot_id: uuid.UUID,
    payload: AppointmentSlotStatusRequest,
    admin_user: User = Depends(require_roles(UserRole.ADMIN)),
    db: Session = Depends(get_db),
):
    return update_slot_status(db, admin_user, slot_id, payload.status)


@router.post("", response_model=AppointmentResponse, status_code=201)
def create_appointment(
    payload: AppointmentCreateRequest,
    customer: User = Depends(require_roles(UserRole.CUSTOMER)),
    db: Session = Depends(get_db),
):
    appt = book_appointment(db, customer, payload)
    return enrich_appointments(db, [appt])[0]


@router.get("/my-appointments", response_model=list[AppointmentResponse])
def my_appointments(
    customer: User = Depends(require_roles(UserRole.CUSTOMER)),
    db: Session = Depends(get_db),
):
    rows = db.scalars(
        select(Appointment)
        .where(Appointment.customer_id == customer.id)
        .order_by(Appointment.created_at.desc())
    ).all()
    return enrich_appointments(db, list(rows))


@router.get("", response_model=list[AppointmentResponse])
def all_appointments(
    _: User = Depends(require_roles(UserRole.STAFF, UserRole.ADMIN)),
    db: Session = Depends(get_db),
):
    rows = db.scalars(
        select(Appointment).order_by(Appointment.created_at.desc())
    ).all()
    return enrich_appointments(db, list(rows))


@router.patch("/{appointment_id}", response_model=AppointmentResponse)
def patch_appointment(
    appointment_id: uuid.UUID,
    payload: AppointmentUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    appt = update_appointment(db, current_user, appointment_id, payload)
    return enrich_appointments(db, [appt])[0]


@router.post("/{appointment_id}/accept", response_model=AppointmentResponse)
def accept(
    appointment_id: uuid.UUID,
    actor: User = Depends(require_roles(UserRole.STAFF, UserRole.ADMIN)),
    db: Session = Depends(get_db),
):
    appt = accept_appointment(db, actor, appointment_id)
    return enrich_appointments(db, [appt])[0]


@router.post("/{appointment_id}/complete", response_model=AppointmentResponse)
def complete(
    appointment_id: uuid.UUID,
    actor: User = Depends(require_roles(UserRole.STAFF, UserRole.ADMIN)),
    db: Session = Depends(get_db),
):
    appt = complete_appointment(db, actor, appointment_id)
    return enrich_appointments(db, [appt])[0]


@router.post("/{appointment_id}/staff-check-in", response_model=TokenResponse)
def staff_check_in(
    appointment_id: uuid.UUID,
    actor: User = Depends(require_roles(UserRole.STAFF, UserRole.ADMIN)),
    db: Session = Depends(get_db),
):
    return staff_check_in_appointment(db, actor, appointment_id)


@router.delete("/{appointment_id}", response_model=AppointmentResponse)
def remove_appointment(
    appointment_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    appt = cancel_appointment(db, current_user, appointment_id)
    return enrich_appointments(db, [appt])[0]


@router.post("/{appointment_id}/check-in", response_model=TokenResponse)
def check_in(
    appointment_id: uuid.UUID,
    customer: User = Depends(require_roles(UserRole.CUSTOMER)),
    db: Session = Depends(get_db),
):
    return check_in_appointment(db, customer, appointment_id)

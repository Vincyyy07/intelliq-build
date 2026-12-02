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
    AppointmentUpdateRequest,
)
from app.schemas.queue import TokenResponse
from app.services.appointment_engine import (
    book_appointment,
    cancel_appointment,
    check_in_appointment,
    create_appointment_slot,
    list_appointment_slots,
    update_appointment,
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


@router.post("", response_model=AppointmentResponse, status_code=201)
def create_appointment(
    payload: AppointmentCreateRequest,
    customer: User = Depends(require_roles(UserRole.CUSTOMER)),
    db: Session = Depends(get_db),
):
    appt = book_appointment(db, customer, payload)
    return AppointmentResponse.model_validate(appt)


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
    return [AppointmentResponse.model_validate(r) for r in rows]


@router.get("", response_model=list[AppointmentResponse])
def all_appointments(
    _: User = Depends(require_roles(UserRole.STAFF, UserRole.ADMIN)),
    db: Session = Depends(get_db),
):
    rows = db.scalars(
        select(Appointment).order_by(Appointment.created_at.desc())
    ).all()
    return [AppointmentResponse.model_validate(r) for r in rows]


@router.patch("/{appointment_id}", response_model=AppointmentResponse)
def patch_appointment(
    appointment_id: uuid.UUID,
    payload: AppointmentUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    appt = update_appointment(db, current_user, appointment_id, payload)
    return AppointmentResponse.model_validate(appt)


@router.delete("/{appointment_id}", response_model=AppointmentResponse)
def remove_appointment(
    appointment_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    appt = cancel_appointment(db, current_user, appointment_id)
    return AppointmentResponse.model_validate(appt)


@router.post("/{appointment_id}/check-in", response_model=TokenResponse)
def check_in(
    appointment_id: uuid.UUID,
    customer: User = Depends(require_roles(UserRole.CUSTOMER)),
    db: Session = Depends(get_db),
):
    return check_in_appointment(db, customer, appointment_id)

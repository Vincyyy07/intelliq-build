import uuid

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import get_current_user, require_roles
from app.models import Counter, User, UserRole
from app.schemas.auth import MessageResponse
from app.schemas.counter import (
    CounterCreateRequest,
    CounterQRResponse,
    CounterResponse,
    CounterUpdateRequest,
    StaffAssignRequest,
)
from app.services.counter_service import (
    assign_staff_to_counter,
    create_counter,
    delete_counter,
    get_counter_by_id,
    list_counters,
    sign_qr_payload,
    update_counter,
)

router = APIRouter(prefix="/api/counters", tags=["Counters"])


@router.get("", response_model=list[CounterResponse])
def get_counters(
    _: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return list_counters(db)


@router.get("/{counter_id}", response_model=CounterResponse)
def get_counter(
    counter_id: uuid.UUID,
    _: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return get_counter_by_id(db, counter_id)


@router.get("/{counter_id}/qr", response_model=CounterQRResponse)
def get_counter_qr(
    counter_id: uuid.UUID,
    _: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    counter = db.get(Counter, counter_id)
    if counter is None:
        # Delegate 404 consistently
        get_counter_by_id(db, counter_id)
    return CounterQRResponse(
        counter_id=counter.id,
        counter_number=counter.number,
        counter_name=counter.name,
        qr_payload=sign_qr_payload(counter),
    )


@router.post("", response_model=CounterResponse, status_code=201)
def create_new_counter(
    payload: CounterCreateRequest,
    admin_user: User = Depends(require_roles(UserRole.ADMIN)),
    db: Session = Depends(get_db),
):
    return create_counter(db, admin_user, payload)


@router.put("/{counter_id}", response_model=CounterResponse)
def edit_counter(
    counter_id: uuid.UUID,
    payload: CounterUpdateRequest,
    admin_user: User = Depends(require_roles(UserRole.ADMIN)),
    db: Session = Depends(get_db),
):
    return update_counter(db, admin_user, counter_id, payload)


@router.post("/{counter_id}/assign", response_model=CounterResponse)
def assign_staff(
    counter_id: uuid.UUID,
    payload: StaffAssignRequest,
    admin_user: User = Depends(require_roles(UserRole.ADMIN)),
    db: Session = Depends(get_db),
):
    return assign_staff_to_counter(db, admin_user, counter_id, payload.staff_id)


@router.delete("/{counter_id}", response_model=MessageResponse)
def remove_counter(
    counter_id: uuid.UUID,
    admin_user: User = Depends(require_roles(UserRole.ADMIN)),
    db: Session = Depends(get_db),
):
    delete_counter(db, admin_user, counter_id)
    return MessageResponse(message="Counter removed successfully.")

import uuid

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import require_roles
from app.models import CounterStatus, TokenStatus, User, UserRole
from app.schemas.counter import CounterResponse
from app.schemas.queue import TokenResponse
from app.services.counter_service import set_counter_status
from app.services.queue_engine import recall_missed_token, transition_token

router = APIRouter(prefix="/api/staff", tags=["Staff"])


@router.post("/tokens/{token_id}/call", response_model=TokenResponse)
def call_token(
    token_id: uuid.UUID,
    actor: User = Depends(require_roles(UserRole.STAFF, UserRole.ADMIN)),
    db: Session = Depends(get_db),
):
    return transition_token(db, actor, token_id, TokenStatus.CALLED)


@router.post("/tokens/{token_id}/start", response_model=TokenResponse)
def start_billing(
    token_id: uuid.UUID,
    actor: User = Depends(require_roles(UserRole.STAFF, UserRole.ADMIN)),
    db: Session = Depends(get_db),
):
    return transition_token(db, actor, token_id, TokenStatus.BILLING)


@router.post("/tokens/{token_id}/complete", response_model=TokenResponse)
def complete_service(
    token_id: uuid.UUID,
    actor: User = Depends(require_roles(UserRole.STAFF, UserRole.ADMIN)),
    db: Session = Depends(get_db),
):
    return transition_token(db, actor, token_id, TokenStatus.SERVED)


@router.post("/tokens/{token_id}/miss", response_model=TokenResponse)
def mark_missed(
    token_id: uuid.UUID,
    actor: User = Depends(require_roles(UserRole.STAFF, UserRole.ADMIN)),
    db: Session = Depends(get_db),
):
    return transition_token(db, actor, token_id, TokenStatus.MISSED)


@router.post("/tokens/{token_id}/recall", response_model=TokenResponse)
def recall_token(
    token_id: uuid.UUID,
    actor: User = Depends(require_roles(UserRole.STAFF, UserRole.ADMIN)),
    db: Session = Depends(get_db),
):
    return recall_missed_token(db, actor, token_id)


@router.post("/counters/{counter_id}/pause", response_model=CounterResponse)
def pause_counter(
    counter_id: uuid.UUID,
    actor: User = Depends(require_roles(UserRole.STAFF, UserRole.ADMIN)),
    db: Session = Depends(get_db),
):
    return set_counter_status(db, actor, counter_id, CounterStatus.PAUSED)


@router.post("/counters/{counter_id}/resume", response_model=CounterResponse)
def resume_counter(
    counter_id: uuid.UUID,
    actor: User = Depends(require_roles(UserRole.STAFF, UserRole.ADMIN)),
    db: Session = Depends(get_db),
):
    return set_counter_status(db, actor, counter_id, CounterStatus.ACTIVE)

import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import get_current_user, require_roles
from app.models import (
    Counter,
    Notification,
    PriorityRule,
    QueueEvent,
    Token,
    TokenStatus,
    User,
    UserRole,
)
from app.schemas.auth import UserResponse
from app.schemas.counter import CounterResponse
from app.schemas.notification import NotificationResponse
from app.schemas.queue import (
    CounterQueueStatusResponse,
    CounterRecommendationResponse,
    PriorityOptionResponse,
    QRScanValidateRequest,
    QRScanValidateResponse,
    TokenCreateRequest,
    TokenResponse,
    TokenTransferRequest,
)
from app.services.counter_service import list_counters
from app.services.queue_engine import (
    generate_token,
    get_counter_queue_status,
    recommend_alternative_counters,
    token_to_response,
    transfer_token,
    transition_token,
    validate_qr_scan,
)

router = APIRouter(prefix="/api/queue", tags=["Queue"])


@router.get("/priority-options", response_model=list[PriorityOptionResponse])
def priority_options(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Return active DB priority rules with eligibility for the current user."""
    rules = db.scalars(
        select(PriorityRule)
        .where(PriorityRule.is_active.is_(True))
        .order_by(PriorityRule.weight.asc(), PriorityRule.code.asc())
    ).all()
    profile_cat = (
        current_user.customer_profile.default_priority_category.upper()
        if current_user.customer_profile
        and current_user.customer_profile.default_priority_category
        else "REGULAR"
    )
    items: list[PriorityOptionResponse] = []
    for r in rules:
        eligible = True
        reason: str | None = None
        if r.requires_verification and profile_cat != r.code.upper():
            eligible = False
            reason = (
                f"Requires admin verification on your account before selecting {r.name}."
            )
        items.append(
            PriorityOptionResponse(
                code=r.code,
                name=r.name,
                weight=r.weight,
                aging_minutes=r.aging_minutes,
                aging_boost=r.aging_boost,
                requires_verification=r.requires_verification,
                is_eligible=eligible,
                ineligible_reason=reason,
            )
        )
    return items


@router.post("/scan/validate", response_model=QRScanValidateResponse)
def scan_validate(
    payload: QRScanValidateRequest,
    customer: User = Depends(require_roles(UserRole.CUSTOMER)),
    db: Session = Depends(get_db),
):
    return validate_qr_scan(db, customer, payload.qr_payload)


@router.post("/tokens", response_model=TokenResponse, status_code=201)
def create_token(
    payload: TokenCreateRequest,
    customer: User = Depends(require_roles(UserRole.CUSTOMER)),
    db: Session = Depends(get_db),
):
    return generate_token(db, customer, payload)


@router.get("/my-tokens", response_model=list[TokenResponse])
def my_tokens(
    customer: User = Depends(require_roles(UserRole.CUSTOMER)),
    db: Session = Depends(get_db),
):
    tokens = db.scalars(
        select(Token)
        .where(Token.customer_id == customer.id)
        .order_by(Token.created_at.desc())
    ).all()
    return [token_to_response(db, t) for t in tokens]


@router.get("/tokens/{token_id}", response_model=TokenResponse)
def get_token(
    token_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    token = db.get(Token, token_id)
    if token is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Token not found."
        )
    if (
        current_user.role == UserRole.CUSTOMER.value
        and token.customer_id != current_user.id
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You can only view your own tokens.",
        )
    return token_to_response(db, token)


@router.get("/counters/{counter_id}", response_model=CounterQueueStatusResponse)
@router.get(
    "/counters/{counter_id}/status", response_model=CounterQueueStatusResponse
)
def counter_queue(
    counter_id: uuid.UUID,
    _: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return get_counter_queue_status(db, counter_id)


@router.post("/tokens/{token_id}/cancel", response_model=TokenResponse)
def cancel_token(
    token_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return transition_token(db, current_user, token_id, TokenStatus.CANCELLED)


@router.get("/recommendations", response_model=list[CounterRecommendationResponse])
def counter_recommendations(
    items_count: int = Query(default=1, ge=1, le=999),
    service_type: str | None = Query(default=None),
    exclude_counter_id: uuid.UUID | None = Query(default=None),
    _: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return recommend_alternative_counters(
        db,
        items_count=items_count,
        service_type=service_type,
        exclude_counter_id=exclude_counter_id,
    )


@router.post("/tokens/{token_id}/transfer", response_model=TokenResponse)
def transfer(
    token_id: uuid.UUID,
    payload: TokenTransferRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return transfer_token(db, current_user, token_id, payload.target_counter_id)


@router.get("/workspace")
def workspace_snapshot(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    counters = list_counters(db)

    if current_user.role == UserRole.CUSTOMER.value:
        tokens = db.scalars(
            select(Token)
            .where(
                (Token.customer_id == current_user.id)
                | (
                    Token.status.in_(
                        (
                            TokenStatus.WAITING.value,
                            TokenStatus.CALLED.value,
                            TokenStatus.BILLING.value,
                        )
                    )
                )
            )
            .order_by(Token.created_at.desc())
        ).all()
        users = [current_user]
        events = []
    else:
        tokens = db.scalars(
            select(Token).order_by(Token.created_at.desc()).limit(500)
        ).all()
        users = db.scalars(select(User).order_by(User.created_at.desc())).all()
        events = db.scalars(
            select(QueueEvent).order_by(QueueEvent.created_at.desc()).limit(100)
        ).all()

    notifications = db.scalars(
        select(Notification)
        .where(Notification.user_id == current_user.id)
        .order_by(Notification.created_at.desc())
        .limit(100)
    ).all()

    return {
        "user": UserResponse.model_validate(current_user),
        "users": [UserResponse.model_validate(u) for u in users],
        "counters": counters,
        "tokens": [token_to_response(db, t) for t in tokens],
        "notifications": [NotificationResponse.model_validate(n) for n in notifications],
        "events": [
            {
                "id": str(e.id),
                "type": e.event_type,
                "at": int(e.created_at.timestamp() * 1000),
                "actorId": str(e.actor_id) if e.actor_id else "system",
                "counterId": str(e.counter_id) if e.counter_id else None,
                "tokenId": str(e.token_id) if e.token_id else None,
            }
            for e in events
        ],
    }

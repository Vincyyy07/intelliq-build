import json
import math
import uuid
from datetime import datetime, timedelta, timezone

import jwt
from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models import (
    Counter,
    CounterStatus,
    Notification,
    PriorityRule,
    QueueEvent,
    ServiceRecord,
    Token,
    TokenStatus,
    User,
    UserRole,
    VirtualQueueEntry,
)
from app.schemas.queue import (
    CounterQueueStatusResponse,
    CounterRecommendationResponse,
    QRScanValidateResponse,
    TokenCreateRequest,
    TokenResponse,
)
from app.services.auth_service import record_audit
from app.services.counter_service import ACTIVE_TOKEN_STATUSES, verify_qr_signature
from app.services.notification_engine import broadcast_queue_update, push_ws_notification
from app.services.prediction_engine import (
    estimate_dynamic_wait_minutes,
    log_prediction,
    predict_service_time_min,
)

# Baseline service time formula (replaced by Gradient Boosting model in Phase 3)
BASELINE_SETUP_SEC = 60
BASELINE_SEC_PER_ITEM = 20
BASELINE_HANDOVER_SEC = 15
NOTIFICATION_WAIT_THRESHOLD_MIN = 3


def baseline_service_minutes(product_count: int) -> float:
    seconds = (
        BASELINE_SETUP_SEC
        + max(1, product_count) * BASELINE_SEC_PER_ITEM
        + BASELINE_HANDOVER_SEC
    )
    return round(seconds / 60.0, 2)


def _create_scan_token(user_id: uuid.UUID, counter_id: uuid.UUID) -> str:
    settings = get_settings()
    now = datetime.now(timezone.utc)
    payload = {
        "sub": str(user_id),
        "counter_id": str(counter_id),
        "purpose": "qr_scan",
        "iat": now,
        "exp": now + timedelta(minutes=30),
    }
    return jwt.encode(
        payload, settings.JWT_SECRET_KEY, algorithm=settings.JWT_ALGORITHM
    )


def _verify_scan_token(scan_token: str, user_id: uuid.UUID, counter_id: uuid.UUID) -> None:
    settings = get_settings()
    try:
        payload = jwt.decode(
            scan_token, settings.JWT_SECRET_KEY, algorithms=[settings.JWT_ALGORITHM]
        )
    except jwt.PyJWTError:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Your QR scan expired or is invalid. Please scan the counter again.",
        )
    if (
        payload.get("purpose") != "qr_scan"
        or payload.get("sub") != str(user_id)
        or payload.get("counter_id") != str(counter_id)
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="QR scan token does not match this user or counter.",
        )


def ordered_active_tokens(db: Session, counter_id: uuid.UUID) -> list[Token]:
    """Order active tokens: BILLING/CALLED first, then WAITING by aged priority & sequence."""
    tokens = db.scalars(
        select(Token).where(
            Token.counter_id == counter_id,
            Token.status.in_(ACTIVE_TOKEN_STATUSES),
        )
    ).all()

    now = datetime.now(timezone.utc)
    status_rank = {
        TokenStatus.BILLING.value: 0,
        TokenStatus.CALLED.value: 1,
        TokenStatus.WAITING.value: 2,
    }

    def effective_priority(t: Token) -> int:
        if t.status != TokenStatus.WAITING.value:
            return t.priority_score
        arr = (
            t.arrival_at
            if t.arrival_at.tzinfo is not None
            else t.arrival_at.replace(tzinfo=timezone.utc)
        )
        waited_min = max(0.0, (now - arr).total_seconds() / 60.0)
        # Anti-starvation aging: +5 priority points per 10 minutes waited
        aging_bonus = int(waited_min // 10) * 5
        return t.priority_score + aging_bonus

    return sorted(
        tokens,
        key=lambda t: (
            status_rank.get(t.status, 9),
            -effective_priority(t),
            t.sequence,
        ),
    )


def estimate_wait_for_ahead(counter: Counter, ahead_tokens: list[Token]) -> int | None:
    if counter.status != CounterStatus.ACTIVE.value:
        return None
    now = datetime.now(timezone.utc)
    total_sec = 0.0
    for t in ahead_tokens:
        svc_sec = max(60.0, t.predicted_service_min * 60.0)
        if t.status == TokenStatus.BILLING.value and t.billing_at is not None:
            billing_at = (
                t.billing_at
                if t.billing_at.tzinfo is not None
                else t.billing_at.replace(tzinfo=timezone.utc)
            )
            elapsed = max(0.0, (now - billing_at).total_seconds())
            total_sec += max(0.0, svc_sec - elapsed)
        else:
            total_sec += svc_sec
    return max(0, int(math.ceil(total_sec / 60.0)))


def token_to_response(
    db: Session, token: Token, counter: Counter | None = None
) -> TokenResponse:
    if counter is None:
        counter = db.get(Counter, token.counter_id)
    position: int | None = None
    ahead = 0
    wait: int | None = 0

    if token.status in ACTIVE_TOKEN_STATUSES and counter is not None:
        queue = ordered_active_tokens(db, counter.id)
        for idx, q in enumerate(queue):
            if q.id == token.id:
                position = idx + 1
                ahead = idx
                wait = (
                    0
                    if token.status == TokenStatus.BILLING.value
                    else estimate_dynamic_wait_minutes(
                        db,
                        counter,
                        queue[:idx],
                        items_count=token.product_count,
                        service_type=token.service_type,
                    )
                )
                break

    return TokenResponse(
        id=token.id,
        number=token.number,
        sequence=token.sequence,
        counter_id=token.counter_id,
        customer_id=token.customer_id,
        customer_name=token.customer_name,
        product_count=token.product_count,
        service_type=token.service_type,
        priority_category=token.priority_category,
        priority_score=token.priority_score,
        is_virtual=token.is_virtual,
        status=token.status,
        arrival_at=token.arrival_at,
        called_at=token.called_at,
        grace_expires_at=token.grace_expires_at,
        billing_at=token.billing_at,
        completed_at=token.completed_at,
        predicted_service_min=token.predicted_service_min,
        entry_wait_min=token.entry_wait_min,
        last_reported_wait_min=token.last_reported_wait_min,
        created_at=token.created_at,
        updated_at=token.updated_at,
        position=position,
        people_ahead=ahead,
        estimated_wait_min=wait,
    )


def validate_qr_scan(
    db: Session, customer: User, raw_payload: str
) -> QRScanValidateResponse:
    try:
        data = json.loads(raw_payload)
    except json.JSONDecodeError:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This is not a valid IntelliQ counter QR code.",
        )

    if (
        not isinstance(data, dict)
        or data.get("type") != "intelliq.counter"
        or data.get("version") != 1
        or not data.get("counterId")
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unknown IntelliQ QR code format.",
        )

    try:
        counter_id = uuid.UUID(str(data["counterId"]))
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid counter reference in QR code.",
        )

    counter = db.get(Counter, counter_id)
    if counter is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Counter not found.",
        )

    # Verify HMAC signature when present; reject tampered signatures
    if "sig" in data and not verify_qr_signature(counter, data.get("sig")):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="QR code signature is invalid or has expired.",
        )

    if counter.status != CounterStatus.ACTIVE.value:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Counter {counter.number} is currently {counter.status.lower()}.",
        )

    queue = ordered_active_tokens(db, counter.id)
    est_wait = estimate_dynamic_wait_minutes(
        db, counter, queue, items_count=1, service_type=counter.service_type
    )
    return QRScanValidateResponse(
        counter_id=counter.id,
        counter_number=counter.number,
        counter_name=counter.name,
        service_type=counter.service_type,
        status=counter.status,
        queue_length=len(queue),
        estimated_wait_min=est_wait,
        scan_token=_create_scan_token(customer.id, counter.id),
    )


def _reconcile_waiting_estimates(db: Session, counter: Counter) -> None:
    queue = ordered_active_tokens(db, counter.id)
    for idx, tok in enumerate(queue):
        if tok.status != TokenStatus.WAITING.value:
            continue
        new_wait = estimate_dynamic_wait_minutes(
            db,
            counter,
            queue[:idx],
            items_count=tok.product_count,
            service_type=tok.service_type,
        )
        if (
            new_wait is not None
            and abs(new_wait - tok.last_reported_wait_min)
            >= NOTIFICATION_WAIT_THRESHOLD_MIN
        ):
            tok.last_reported_wait_min = new_wait
            db.add(
                Notification(
                    user_id=tok.customer_id,
                    token_id=tok.id,
                    kind="estimate",
                    title="Wait estimate updated",
                    body=f"The updated estimate for {tok.number} is {new_wait} min.",
                )
            )


def generate_token(
    db: Session, customer: User, data: TokenCreateRequest
) -> TokenResponse:
    if data.scan_token:
        _verify_scan_token(data.scan_token, customer.id, data.counter_id)

    # Prevent duplicate active token per customer
    existing_active = db.scalar(
        select(Token).where(
            Token.customer_id == customer.id,
            Token.status.in_(ACTIVE_TOKEN_STATUSES),
        )
    )
    if existing_active is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="You already have an active token. Complete or cancel it before joining another queue.",
        )

    # Lock counter row for atomic sequence assignment on PostgreSQL
    stmt = select(Counter).where(Counter.id == data.counter_id)
    if db.bind and db.bind.dialect.name == "postgresql":
        stmt = stmt.with_for_update()
    counter = db.scalar(stmt)

    if counter is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Counter not found."
        )
    if counter.status != CounterStatus.ACTIVE.value:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This counter is not active. Please choose an active counter.",
        )

    priority_rule = db.scalar(
        select(PriorityRule).where(
            PriorityRule.code == data.priority_category.upper(),
            PriorityRule.is_active.is_(True),
        )
    )
    if priority_rule and priority_rule.requires_verification:
        profile_cat = (
            customer.customer_profile.default_priority_category
            if customer.customer_profile
            else "REGULAR"
        )
        if profile_cat.upper() != priority_rule.code:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Priority category {priority_rule.code} requires verification.",
            )
    priority_score = priority_rule.weight if priority_rule else 0

    counter.next_sequence += 1
    seq = counter.next_sequence
    token_number = f"C{counter.number}-{seq:03d}"

    queue_before = ordered_active_tokens(db, counter.id)
    svc_type = (data.service_type or counter.service_type).strip().lower()
    pred_service_min, _, svc_features = predict_service_time_min(
        items_count=data.product_count,
        service_type=svc_type,
    )
    est_wait = (
        estimate_dynamic_wait_minutes(
            db,
            counter,
            queue_before,
            items_count=data.product_count,
            service_type=svc_type,
        )
        or 0
    )

    token = Token(
        number=token_number,
        sequence=seq,
        counter_id=counter.id,
        customer_id=customer.id,
        customer_name=data.customer_name.strip(),
        product_count=data.product_count,
        service_type=svc_type,
        priority_category=data.priority_category.upper(),
        priority_score=priority_score,
        is_virtual=data.is_virtual,
        status=TokenStatus.WAITING.value,
        predicted_service_min=pred_service_min,
        entry_wait_min=est_wait,
        last_reported_wait_min=est_wait,
    )
    db.add(token)
    db.flush()
    log_prediction(
        db,
        model_type="service_time",
        predicted_value_min=pred_service_min,
        features=svc_features,
        counter_id=counter.id,
        token_id=token.id,
    )
    log_prediction(
        db,
        model_type="waiting_time",
        predicted_value_min=float(est_wait),
        features={"queue_length": len(queue_before), "items_count": data.product_count},
        counter_id=counter.id,
        token_id=token.id,
    )

    if data.is_virtual:
        db.add(
            VirtualQueueEntry(
                token_id=token.id,
                customer_id=customer.id,
                counter_id=counter.id,
                channel="web",
            )
        )

    db.add(
        Notification(
            user_id=customer.id,
            token_id=token.id,
            kind="created",
            title="Token generated",
            body=f"Your token {token.number} is ready. Estimated wait: {est_wait} min.",
        )
    )
    if counter.staff_id:
        db.add(
            Notification(
                user_id=counter.staff_id,
                token_id=token.id,
                kind="created",
                title="Customer joined your queue",
                body=f"{token.customer_name} joined with token {token.number}.",
            )
        )

    db.add(
        QueueEvent(
            event_type="TOKEN_CREATED",
            actor_id=customer.id,
            counter_id=counter.id,
            token_id=token.id,
        )
    )
    record_audit(db, customer.id, "TOKEN_CREATED", "token", str(token.id))
    db.commit()
    db.refresh(token)
    push_ws_notification(
        customer.id,
        "created",
        "Token generated",
        f"Your token {token.number} is ready. Estimated wait: {est_wait} min.",
        token.id,
    )
    if counter.staff_id:
        push_ws_notification(
            counter.staff_id,
            "created",
            "Customer joined your queue",
            f"{token.customer_name} joined with token {token.number}.",
            token.id,
        )
    broadcast_queue_update("TOKEN_CREATED", counter.id, token.id)
    return token_to_response(db, token, counter)


def get_counter_queue_status(
    db: Session, counter_id: uuid.UUID
) -> CounterQueueStatusResponse:
    counter = db.get(Counter, counter_id)
    if counter is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Counter not found."
        )
    queue = ordered_active_tokens(db, counter.id)
    est_wait = estimate_dynamic_wait_minutes(
        db, counter, queue, items_count=1, service_type=counter.service_type
    )
    return CounterQueueStatusResponse(
        counter_id=counter.id,
        counter_number=counter.number,
        counter_name=counter.name,
        status=counter.status,
        queue_length=len(queue),
        waiting_count=sum(1 for t in queue if t.status != TokenStatus.BILLING.value),
        estimated_wait_min=est_wait,
        tokens=[token_to_response(db, t, counter) for t in queue],
    )


def transition_token(
    db: Session, actor: User, token_id: uuid.UUID, target: TokenStatus
) -> TokenResponse:
    token = db.get(Token, token_id)
    if token is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Token not found."
        )
    counter = db.get(Counter, token.counter_id)
    if counter is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Counter not found."
        )

    if actor.role == UserRole.CUSTOMER.value:
        if token.customer_id != actor.id or target != TokenStatus.CANCELLED:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You can only cancel your own token.",
            )
    elif actor.role == UserRole.STAFF.value and counter.staff_id != actor.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This counter is not assigned to you.",
        )

    allowed: dict[str, set[TokenStatus]] = {
        TokenStatus.WAITING.value: {TokenStatus.CALLED, TokenStatus.CANCELLED},
        TokenStatus.CALLED.value: {
            TokenStatus.BILLING,
            TokenStatus.MISSED,
            TokenStatus.CANCELLED,
        },
        TokenStatus.BILLING.value: {TokenStatus.SERVED},
        TokenStatus.SERVED.value: set(),
        TokenStatus.MISSED.value: set(),
        TokenStatus.CANCELLED.value: set(),
    }
    if target not in allowed.get(token.status, set()):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Cannot transition token from {token.status} to {target.value}.",
        )

    queue = ordered_active_tokens(db, counter.id)
    front = queue[0] if queue else None
    if target in (TokenStatus.CALLED, TokenStatus.BILLING):
        if counter.status != CounterStatus.ACTIVE.value:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Counter must be ACTIVE to call or start billing.",
            )
        if front is None or front.id != token.id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Only the next token in queue can be called or billed.",
            )

    now = datetime.now(timezone.utc)
    settings = get_settings()
    token.status = target.value

    if target == TokenStatus.CALLED:
        token.called_at = now
        token.grace_expires_at = now + timedelta(
            seconds=settings.NO_SHOW_GRACE_SECONDS
        )
    elif target == TokenStatus.BILLING:
        token.billing_at = now
        token.grace_expires_at = None
    elif target in (TokenStatus.SERVED, TokenStatus.MISSED, TokenStatus.CANCELLED):
        token.completed_at = now
        token.grace_expires_at = None

    if target in (TokenStatus.SERVED, TokenStatus.MISSED):
        arrival_at = (
            token.arrival_at
            if token.arrival_at.tzinfo is not None
            else token.arrival_at.replace(tzinfo=timezone.utc)
        )
        actual_wait = None
        actual_svc = None
        if token.billing_at is not None:
            b_at = (
                token.billing_at
                if token.billing_at.tzinfo is not None
                else token.billing_at.replace(tzinfo=timezone.utc)
            )
            actual_wait = round(max(0.0, (b_at - arrival_at).total_seconds() / 60.0), 2)
            actual_svc = round(max(0.0, (now - b_at).total_seconds() / 60.0), 2)
        db.add(
            ServiceRecord(
                token_id=token.id,
                counter_id=counter.id,
                staff_id=counter.staff_id,
                product_count=token.product_count,
                service_type=token.service_type,
                actual_wait_min=actual_wait,
                actual_service_min=actual_svc,
                outcome=target.value,
            )
        )

    notice_map = {
        TokenStatus.CALLED: (
            "called",
            "It's your turn",
            f"Please proceed to Counter {counter.number} ({counter.name}).",
        ),
        TokenStatus.BILLING: (
            "billing",
            "Billing started",
            f"Your items are being checked out at {counter.name}.",
        ),
        TokenStatus.SERVED: (
            "served",
            "Checkout completed",
            f"Your token {token.number} has been marked as served.",
        ),
        TokenStatus.MISSED: (
            "missed",
            "Turn marked as missed",
            "You missed the grace window. Request a recall or scan a counter to rejoin.",
        ),
        TokenStatus.CANCELLED: (
            "cancelled",
            "Token cancelled",
            f"{token.number} has been removed from the queue.",
        ),
    }
    kind, title, body = notice_map[target]
    db.add(
        Notification(
            user_id=token.customer_id,
            token_id=token.id,
            kind=kind,
            title=title,
            body=body,
        )
    )
    db.add(
        QueueEvent(
            event_type=target.value,
            actor_id=actor.id,
            counter_id=counter.id,
            token_id=token.id,
        )
    )
    record_audit(db, actor.id, f"TOKEN_{target.value}", "token", str(token.id))
    _reconcile_waiting_estimates(db, counter)
    db.commit()
    db.refresh(token)
    push_ws_notification(token.customer_id, kind, title, body, token.id)
    broadcast_queue_update(f"TOKEN_{target.value}", counter.id, token.id)
    return token_to_response(db, token, counter)


def recall_missed_token(
    db: Session, actor: User, token_id: uuid.UUID
) -> TokenResponse:
    token = db.get(Token, token_id)
    if token is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Token not found."
        )
    counter = db.get(Counter, token.counter_id)
    if counter is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Counter not found."
        )
    if actor.role == UserRole.STAFF.value and counter.staff_id != actor.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This counter is not assigned to you.",
        )
    if token.status != TokenStatus.MISSED.value:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only MISSED tokens can be recalled.",
        )
    other_active = db.scalar(
        select(Token).where(
            Token.customer_id == token.customer_id,
            Token.status.in_(ACTIVE_TOKEN_STATUSES),
            Token.id != token.id,
        )
    )
    if other_active is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Customer already has another active token.",
        )

    token.status = TokenStatus.WAITING.value
    token.completed_at = None
    token.grace_expires_at = None
    db.add(
        Notification(
            user_id=token.customer_id,
            token_id=token.id,
            kind="resumed",
            title="Token recalled to queue",
            body=f"Your token {token.number} has been restored to {counter.name}.",
        )
    )
    db.add(
        QueueEvent(
            event_type="TOKEN_RECALLED",
            actor_id=actor.id,
            counter_id=counter.id,
            token_id=token.id,
        )
    )
    record_audit(db, actor.id, "TOKEN_RECALLED", "token", str(token.id))
    db.commit()
    db.refresh(token)
    push_ws_notification(
        token.customer_id,
        "resumed",
        "Token recalled to queue",
        f"Your token {token.number} has been restored to {counter.name}.",
        token.id,
    )
    broadcast_queue_update("TOKEN_RECALLED", counter.id, token.id)
    return token_to_response(db, token, counter)


def recommend_alternative_counters(
    db: Session,
    items_count: int = 1,
    service_type: str | None = None,
    exclude_counter_id: uuid.UUID | None = None,
) -> list[CounterRecommendationResponse]:
    """Rank active eligible counters by best estimated wait time."""
    counters = db.scalars(
        select(Counter)
        .where(Counter.status == CounterStatus.ACTIVE.value)
        .order_by(Counter.number.asc())
    ).all()

    candidates: list[CounterRecommendationResponse] = []
    req_service = service_type.strip().lower() if service_type else None
    for c in counters:
        if exclude_counter_id is not None and c.id == exclude_counter_id:
            continue
        if req_service and c.service_type != req_service and c.service_type != "standard":
            continue
        queue = ordered_active_tokens(db, c.id)
        est = estimate_dynamic_wait_minutes(
            db, c, queue, items_count=items_count, service_type=req_service or c.service_type
        )
        candidates.append(
            CounterRecommendationResponse(
                counter_id=c.id,
                counter_number=c.number,
                counter_name=c.name,
                service_type=c.service_type,
                queue_length=len(queue),
                estimated_wait_min=est if est is not None else 999,
                has_staff=c.staff_id is not None,
                is_recommended=False,
            )
        )

    candidates.sort(
        key=lambda item: (
            item.estimated_wait_min,
            0 if item.has_staff else 1,
            item.queue_length,
        )
    )
    if candidates:
        candidates[0].is_recommended = True
    return candidates


def transfer_token(
    db: Session,
    actor: User,
    token_id: uuid.UUID,
    target_counter_id: uuid.UUID,
) -> TokenResponse:
    token = db.get(Token, token_id)
    if token is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Token not found."
        )
    if (
        actor.role == UserRole.CUSTOMER.value
        and token.customer_id != actor.id
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You can only transfer your own token.",
        )
    if token.status != TokenStatus.WAITING.value:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only WAITING tokens can be transferred to another counter.",
        )
    if token.counter_id == target_counter_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Token is already in this counter's queue.",
        )

    stmt = select(Counter).where(Counter.id == target_counter_id)
    if db.bind and db.bind.dialect.name == "postgresql":
        stmt = stmt.with_for_update()
    target_counter = db.scalar(stmt)
    if target_counter is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Target counter not found."
        )
    if target_counter.status != CounterStatus.ACTIVE.value:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Target counter is not active.",
        )

    old_counter_id = token.counter_id
    target_counter.next_sequence += 1
    new_seq = target_counter.next_sequence
    new_number = f"C{target_counter.number}-{new_seq:03d}"

    queue_before = ordered_active_tokens(db, target_counter.id)
    est_wait = (
        estimate_dynamic_wait_minutes(
            db,
            target_counter,
            queue_before,
            items_count=token.product_count,
            service_type=token.service_type,
        )
        or 0
    )

    token.counter_id = target_counter.id
    token.sequence = new_seq
    token.number = new_number
    token.last_reported_wait_min = est_wait

    title = "Token transferred"
    body = f"Your token was moved to {target_counter.name} as {new_number}. Estimated wait: {est_wait} min."
    db.add(
        Notification(
            user_id=token.customer_id,
            token_id=token.id,
            kind="position",
            title=title,
            body=body,
        )
    )
    db.add(
        QueueEvent(
            event_type="TOKEN_TRANSFERRED",
            actor_id=actor.id,
            counter_id=target_counter.id,
            token_id=token.id,
            details=json.dumps({"from_counter_id": str(old_counter_id)}),
        )
    )
    record_audit(
        db,
        actor.id,
        "TOKEN_TRANSFERRED",
        "token",
        str(token.id),
        {
            "from_counter_id": str(old_counter_id),
            "to_counter_id": str(target_counter.id),
        },
    )
    db.commit()
    db.refresh(token)
    push_ws_notification(token.customer_id, "position", title, body, token.id)
    broadcast_queue_update("TOKEN_TRANSFERRED", target_counter.id, token.id)
    return token_to_response(db, token, target_counter)

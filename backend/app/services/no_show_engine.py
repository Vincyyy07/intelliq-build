import asyncio
import logging
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import SessionLocal
from app.models import (
    Counter,
    Notification,
    QueueEvent,
    ServiceRecord,
    Token,
    TokenStatus,
)
from app.services.auth_service import record_audit
from app.services.notification_engine import broadcast_queue_update, push_ws_notification

logger = logging.getLogger("intelliq.noshow")


def process_expired_called_tokens(
    db: Session, now: datetime | None = None
) -> int:
    """Mark CALLED tokens whose grace period has expired as MISSED."""
    current = now or datetime.now(timezone.utc)
    expired_tokens = db.scalars(
        select(Token).where(
            Token.status == TokenStatus.CALLED.value,
            Token.grace_expires_at.is_not(None),
            Token.grace_expires_at <= current,
        )
    ).all()

    if not expired_tokens:
        return 0

    for token in expired_tokens:
        counter = db.get(Counter, token.counter_id)
        token.status = TokenStatus.MISSED.value
        token.completed_at = current
        token.grace_expires_at = None

        db.add(
            ServiceRecord(
                token_id=token.id,
                counter_id=token.counter_id,
                staff_id=counter.staff_id if counter else None,
                product_count=token.product_count,
                service_type=token.service_type,
                actual_wait_min=None,
                actual_service_min=None,
                outcome=TokenStatus.MISSED.value,
            )
        )
        db.add(
            Notification(
                user_id=token.customer_id,
                token_id=token.id,
                kind="missed",
                title="Turn marked as missed",
                body=f"Your grace window for {token.number} expired. Please ask staff to recall or rejoin.",
            )
        )
        db.add(
            QueueEvent(
                event_type="AUTO_MISSED",
                actor_id=None,
                counter_id=token.counter_id,
                token_id=token.id,
            )
        )
        record_audit(
            db,
            None,
            "TOKEN_AUTO_MISSED",
            "token",
            str(token.id),
            {"number": token.number},
        )

    db.commit()
    for token in expired_tokens:
        push_ws_notification(
            token.customer_id,
            "missed",
            "Turn marked as missed",
            f"Your grace window for {token.number} expired. Please ask staff to recall or rejoin.",
            token.id,
        )
        broadcast_queue_update("TOKEN_AUTO_MISSED", token.counter_id, token.id)
    logger.info("Auto-marked %d expired token(s) as MISSED", len(expired_tokens))
    return len(expired_tokens)


async def no_show_monitor_loop(interval_seconds: int = 10) -> None:
    """Background loop checking expired CALLED tokens independently of clients."""
    while True:
        try:
            with SessionLocal() as db:
                process_expired_called_tokens(db)
        except Exception as exc:
            logger.exception("No-show monitor error: %s", exc)
        await asyncio.sleep(interval_seconds)

import uuid

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Notification, User
from app.websocket.manager import ws_manager


def create_and_push_notification(
    db: Session,
    user_id: uuid.UUID,
    kind: str,
    title: str,
    body: str,
    token_id: uuid.UUID | None = None,
) -> Notification:
    notice = Notification(
        user_id=user_id,
        token_id=token_id,
        kind=kind,
        title=title,
        body=body,
    )
    db.add(notice)
    return notice


def push_ws_notification(
    user_id: uuid.UUID,
    kind: str,
    title: str,
    body: str,
    token_id: uuid.UUID | None = None,
) -> None:
    ws_manager.emit_sync(
        ws_manager.send_to_user(
            user_id,
            {
                "type": "notification",
                "kind": kind,
                "title": title,
                "body": body,
                "token_id": str(token_id) if token_id else None,
            },
        )
    )


def broadcast_queue_update(
    event: str,
    counter_id: uuid.UUID | None = None,
    token_id: uuid.UUID | None = None,
) -> None:
    ws_manager.emit_sync(
        ws_manager.broadcast_all(
            {
                "type": "queue_updated",
                "event": event,
                "counter_id": str(counter_id) if counter_id else None,
                "token_id": str(token_id) if token_id else None,
            }
        )
    )


def list_user_notifications(
    db: Session, user: User, unread_only: bool = False, limit: int = 100
) -> list[Notification]:
    stmt = select(Notification).where(Notification.user_id == user.id)
    if unread_only:
        stmt = stmt.where(Notification.is_read.is_(False))
    stmt = stmt.order_by(Notification.created_at.desc()).limit(limit)
    return list(db.scalars(stmt).all())


def mark_notification_read(
    db: Session, user: User, notification_id: uuid.UUID
) -> Notification:
    notice = db.get(Notification, notification_id)
    if notice is None or notice.user_id != user.id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Notification not found.",
        )
    notice.is_read = True
    db.commit()
    db.refresh(notice)
    return notice


def mark_all_notifications_read(db: Session, user: User) -> int:
    unread = db.scalars(
        select(Notification).where(
            Notification.user_id == user.id,
            Notification.is_read.is_(False),
        )
    ).all()
    for n in unread:
        n.is_read = True
    db.commit()
    return len(unread)

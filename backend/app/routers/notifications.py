import uuid

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import get_current_user
from app.models import User
from app.schemas.auth import MessageResponse
from app.schemas.notification import NotificationResponse
from app.services.notification_engine import (
    list_user_notifications,
    mark_all_notifications_read,
    mark_notification_read,
)

router = APIRouter(prefix="/api/notifications", tags=["Notifications"])


@router.get("", response_model=list[NotificationResponse])
def get_notifications(
    unread_only: bool = Query(default=False),
    limit: int = Query(default=100, ge=1, le=500),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    rows = list_user_notifications(db, current_user, unread_only=unread_only, limit=limit)
    return [NotificationResponse.model_validate(r) for r in rows]


@router.patch("/read-all", response_model=MessageResponse)
def read_all(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    count = mark_all_notifications_read(db, current_user)
    return MessageResponse(message=f"Marked {count} notification(s) as read.")


@router.patch("/{notification_id}/read", response_model=NotificationResponse)
def read_one(
    notification_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    updated = mark_notification_read(db, current_user, notification_id)
    return NotificationResponse.model_validate(updated)

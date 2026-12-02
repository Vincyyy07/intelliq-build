import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict


class NotificationResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    user_id: uuid.UUID
    token_id: uuid.UUID | None
    kind: str
    title: str
    body: str
    is_read: bool
    created_at: datetime

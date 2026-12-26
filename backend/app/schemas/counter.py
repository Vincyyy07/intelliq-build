import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field


class CounterCreateRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=100)
    service_type: str = Field(default="standard", min_length=2, max_length=50)


class CounterUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=100)
    service_type: str | None = Field(default=None, min_length=2, max_length=50)
    status: str | None = Field(default=None)


class StaffAssignRequest(BaseModel):
    staff_id: uuid.UUID | None = None


class CounterResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    number: int
    name: str
    service_type: str
    status: str
    staff_id: uuid.UUID | None
    next_sequence: int
    created_at: datetime
    updated_at: datetime
    active_queue_length: int = 0


class CounterQRResponse(BaseModel):
    counter_id: uuid.UUID
    counter_number: int
    counter_name: str
    qr_payload: str

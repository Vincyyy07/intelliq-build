import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field


class AppointmentSlotCreateRequest(BaseModel):
    counter_id: uuid.UUID | None = None
    service_type: str = Field(default="standard", max_length=50)
    start_time: datetime
    end_time: datetime
    capacity: int = Field(default=5, ge=1, le=200)


class AppointmentSlotResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    counter_id: uuid.UUID | None
    service_type: str
    start_time: datetime
    end_time: datetime
    capacity: int
    booked_count: int
    remaining_capacity: int = 0
    status: str
    created_at: datetime


class AppointmentSlotStatusRequest(BaseModel):
    status: str = Field(..., pattern="^(OPEN|CLOSED)$")


class AppointmentCreateRequest(BaseModel):
    slot_id: uuid.UUID
    product_count: int = Field(default=1, ge=1, le=999)
    priority_category: str = Field(default="REGULAR", max_length=40)
    notes: str | None = Field(default=None, max_length=500)


class AppointmentUpdateRequest(BaseModel):
    slot_id: uuid.UUID | None = None
    counter_id: uuid.UUID | None = None
    product_count: int | None = Field(default=None, ge=1, le=999)
    notes: str | None = Field(default=None, max_length=500)


class AppointmentResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    slot_id: uuid.UUID
    customer_id: uuid.UUID
    counter_id: uuid.UUID | None
    token_id: uuid.UUID | None
    product_count: int
    priority_category: str
    status: str
    checked_in_at: datetime | None
    notes: str | None
    created_at: datetime
    updated_at: datetime
    customer_name: str | None = None
    customer_email: str | None = None
    slot_start_time: datetime | None = None
    slot_end_time: datetime | None = None
    service_type: str | None = None
    counter_name: str | None = None
    counter_number: int | None = None

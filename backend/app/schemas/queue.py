import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field


class QRScanValidateRequest(BaseModel):
    qr_payload: str = Field(..., min_length=2, max_length=2000)


class QRScanValidateResponse(BaseModel):
    counter_id: uuid.UUID
    counter_number: int
    counter_name: str
    service_type: str
    status: str
    queue_length: int
    estimated_wait_min: int | None
    scan_token: str


class TokenCreateRequest(BaseModel):
    counter_id: uuid.UUID
    customer_name: str = Field(..., min_length=2, max_length=120)
    product_count: int = Field(..., ge=1, le=999)
    service_type: str | None = Field(default=None, max_length=50)
    priority_category: str = Field(default="REGULAR", max_length=40)
    is_virtual: bool = False
    scan_token: str | None = None


class TokenResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    number: str
    sequence: int
    counter_id: uuid.UUID
    customer_id: uuid.UUID
    customer_name: str
    product_count: int
    service_type: str
    priority_category: str
    priority_score: int
    is_virtual: bool
    status: str
    arrival_at: datetime
    called_at: datetime | None
    grace_expires_at: datetime | None
    billing_at: datetime | None
    completed_at: datetime | None
    predicted_service_min: float
    entry_wait_min: int
    last_reported_wait_min: int
    created_at: datetime
    updated_at: datetime
    position: int | None = None
    people_ahead: int = 0
    estimated_wait_min: int | None = None


class CounterQueueStatusResponse(BaseModel):
    counter_id: uuid.UUID
    counter_number: int
    counter_name: str
    status: str
    queue_length: int
    waiting_count: int
    estimated_wait_min: int | None
    tokens: list[TokenResponse]


class TokenTransferRequest(BaseModel):
    target_counter_id: uuid.UUID


class CounterRecommendationResponse(BaseModel):
    counter_id: uuid.UUID
    counter_number: int
    counter_name: str
    service_type: str
    queue_length: int
    estimated_wait_min: int
    has_staff: bool
    is_recommended: bool


class PriorityOptionResponse(BaseModel):
    code: str
    name: str
    weight: int
    aging_minutes: int
    aging_boost: int
    requires_verification: bool
    is_eligible: bool
    ineligible_reason: str | None = None

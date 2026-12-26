import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field


class PriorityRuleCreateRequest(BaseModel):
    code: str = Field(..., min_length=2, max_length=40)
    name: str = Field(..., min_length=2, max_length=100)
    weight: int = Field(default=0, ge=0, le=1000)
    aging_minutes: int = Field(default=10, ge=1, le=120)
    aging_boost: int = Field(default=5, ge=0, le=100)
    requires_verification: bool = False
    is_active: bool = True


class PriorityRuleResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    code: str
    name: str
    weight: int
    aging_minutes: int
    aging_boost: int
    requires_verification: bool
    is_active: bool
    created_at: datetime


class AllocationRecommendation(BaseModel):
    action: str
    priority: str
    counter_id: uuid.UUID | None = None
    counter_name: str | None = None
    suggested_staff_id: uuid.UUID | None = None
    suggested_staff_name: str | None = None
    reason: str
    requires_admin_confirmation: bool = True

import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field


class ServiceTimePredictRequest(BaseModel):
    items_count: int = Field(..., ge=1, le=999)
    service_type: str = Field(default="standard", max_length=50)
    hour: int | None = Field(default=None, ge=0, le=23)
    arrival_minute: int | None = Field(default=None, ge=0, le=59)
    day_of_week: int | None = Field(default=None, ge=0, le=6)
    is_peak_hour: int | None = Field(default=None, ge=0, le=1)
    is_weekend: int | None = Field(default=None, ge=0, le=1)
    counter_id: uuid.UUID | None = None
    token_id: uuid.UUID | None = None


class WaitingTimePredictRequest(BaseModel):
    queue_length: int = Field(..., ge=0, le=500)
    items_count: int = Field(..., ge=1, le=999)
    service_type: str = Field(default="standard", max_length=50)
    avg_service_time_min: float | None = Field(default=None, ge=0.1, le=120.0)
    counters_open: int | None = Field(default=None, ge=1, le=100)
    staff_available: int | None = Field(default=None, ge=0, le=200)
    hour: int | None = Field(default=None, ge=0, le=23)
    arrival_minute: int | None = Field(default=None, ge=0, le=59)
    is_peak_hour: int | None = Field(default=None, ge=0, le=1)
    day_of_week: int | None = Field(default=None, ge=0, le=6)
    is_weekend: int | None = Field(default=None, ge=0, le=1)
    counter_id: uuid.UUID | None = None
    token_id: uuid.UUID | None = None


class PredictionResultResponse(BaseModel):
    predicted_minutes: float
    model_type: str
    used_ml_model: bool
    features_used: dict


class PredictionLogResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    token_id: uuid.UUID | None
    counter_id: uuid.UUID | None
    model_type: str
    model_version: str
    predicted_value_min: float
    actual_value_min: float | None
    created_at: datetime

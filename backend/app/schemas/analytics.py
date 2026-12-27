import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict


class CounterAnalyticsItem(BaseModel):
    id: uuid.UUID
    name: str
    status: str
    queue: int
    utilization: int
    estimated_wait_min: int | None


class HourlyAnalyticsItem(BaseModel):
    hour: str
    arrivals: int
    predicted: float | None
    actual: float | None


class OutcomeAnalyticsItem(BaseModel):
    name: str
    value: int


class AnalyticsOverviewResponse(BaseModel):
    customers: int
    waiting: int
    billing: int
    completed: int
    missed: int
    active: int
    predicted: float | None
    actual: float | None
    counters: list[CounterAnalyticsItem]
    hours: list[HourlyAnalyticsItem]
    outcomes: list[OutcomeAnalyticsItem]
    count: int


class ForecastHourItem(BaseModel):
    hour: int
    hour_label: str
    historical_avg_arrivals: float
    weekday_avg_arrivals: float = 0.0
    live_arrivals: int = 0
    scheduled_appointments: int = 0
    forecast_arrivals: float
    is_peak_predicted: bool
    recommended_counters: int


class ForecastSummaryResponse(BaseModel):
    target_date: str
    day_of_week: int
    day_name: str = ""
    methodology: str
    live_tokens_used: int = 0
    peak_hours: list[str]
    hourly_series: list[ForecastHourItem]


class BottleneckAlertResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    counter_id: uuid.UUID | None
    severity: str
    reason_code: str
    message: str
    recommendation: str
    is_resolved: bool
    resolved_at: datetime | None
    created_at: datetime

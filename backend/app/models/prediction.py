import uuid

from sqlalchemy import Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampMixin, UUIDPrimaryKeyMixin


class PredictionLog(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "prediction_logs"

    token_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("tokens.id", ondelete="SET NULL"), nullable=True, index=True
    )
    counter_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("counters.id", ondelete="SET NULL"), nullable=True, index=True
    )
    model_type: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    model_version: Mapped[str] = mapped_column(String(40), nullable=False, default="1.0")
    features_json: Mapped[str] = mapped_column(Text, nullable=False)
    predicted_value_min: Mapped[float] = mapped_column(Float, nullable=False)
    actual_value_min: Mapped[float | None] = mapped_column(Float, nullable=True)


class CounterSnapshot(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "counter_snapshots"

    counter_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("counters.id", ondelete="CASCADE"), nullable=False, index=True
    )
    queue_length: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    active_wait_min: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    utilization_pct: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    status: Mapped[str] = mapped_column(String(20), nullable=False)

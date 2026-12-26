import uuid
from datetime import datetime
from enum import StrEnum

from sqlalchemy import (
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampMixin, UUIDPrimaryKeyMixin, utcnow


class TokenStatus(StrEnum):
    WAITING = "WAITING"
    CALLED = "CALLED"
    BILLING = "BILLING"
    SERVED = "SERVED"
    MISSED = "MISSED"
    CANCELLED = "CANCELLED"


class PriorityRule(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "priority_rules"

    code: Mapped[str] = mapped_column(String(40), nullable=False, unique=True)
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    weight: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    aging_minutes: Mapped[int] = mapped_column(Integer, nullable=False, default=10)
    aging_boost: Mapped[int] = mapped_column(Integer, nullable=False, default=5)
    requires_verification: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False
    )
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)


class Token(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "tokens"
    __table_args__ = (
        Index("ix_tokens_counter_status_seq", "counter_id", "status", "sequence"),
        Index("ix_tokens_customer_status", "customer_id", "status"),
    )

    number: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    sequence: Mapped[int] = mapped_column(Integer, nullable=False)
    counter_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("counters.id", ondelete="CASCADE"), nullable=False, index=True
    )
    customer_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    customer_name: Mapped[str] = mapped_column(String(120), nullable=False)
    product_count: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    service_type: Mapped[str] = mapped_column(
        String(50), nullable=False, default="standard"
    )
    priority_category: Mapped[str] = mapped_column(
        String(40), nullable=False, default="REGULAR"
    )
    priority_score: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    is_virtual: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    status: Mapped[str] = mapped_column(
        String(20), nullable=False, default=TokenStatus.WAITING.value, index=True
    )

    arrival_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    called_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    grace_expires_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    billing_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    completed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    predicted_service_min: Mapped[float] = mapped_column(
        Float, nullable=False, default=0.0
    )
    entry_wait_min: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    last_reported_wait_min: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0
    )


class QueueEvent(Base, UUIDPrimaryKeyMixin):
    __tablename__ = "queue_events"
    __table_args__ = (Index("ix_queue_events_created", "created_at"),)

    event_type: Mapped[str] = mapped_column(String(50), nullable=False, index=True)
    actor_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    counter_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("counters.id", ondelete="SET NULL"), nullable=True, index=True
    )
    token_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("tokens.id", ondelete="SET NULL"), nullable=True, index=True
    )
    details: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class ServiceRecord(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "service_records"

    token_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("tokens.id", ondelete="CASCADE"),
        nullable=False,
        unique=True,
        index=True,
    )
    counter_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("counters.id", ondelete="CASCADE"), nullable=False, index=True
    )
    staff_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    product_count: Mapped[int] = mapped_column(Integer, nullable=False)
    service_type: Mapped[str] = mapped_column(String(50), nullable=False)
    actual_wait_min: Mapped[float | None] = mapped_column(Float, nullable=True)
    actual_service_min: Mapped[float | None] = mapped_column(Float, nullable=True)
    outcome: Mapped[str] = mapped_column(String(20), nullable=False)


class VirtualQueueEntry(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "virtual_queue_entries"

    token_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("tokens.id", ondelete="CASCADE"), nullable=False, unique=True
    )
    customer_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    counter_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("counters.id", ondelete="CASCADE"), nullable=False, index=True
    )
    channel: Mapped[str] = mapped_column(String(30), nullable=False, default="web")
    is_checked_in: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)

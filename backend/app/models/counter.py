import uuid
from datetime import datetime
from enum import StrEnum

from sqlalchemy import Boolean, DateTime, ForeignKey, Index, Integer, String
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, TimestampMixin, UUIDPrimaryKeyMixin, utcnow


class CounterStatus(StrEnum):
    ACTIVE = "ACTIVE"
    PAUSED = "PAUSED"
    OFFLINE = "OFFLINE"


class Counter(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "counters"

    number: Mapped[int] = mapped_column(Integer, nullable=False, unique=True, index=True)
    name: Mapped[str] = mapped_column(String(100), nullable=False, unique=True)
    service_type: Mapped[str] = mapped_column(
        String(50), nullable=False, default="standard"
    )
    status: Mapped[str] = mapped_column(
        String(20), nullable=False, default=CounterStatus.ACTIVE.value, index=True
    )
    staff_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    next_sequence: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    qr_secret_version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)

    assignments: Mapped[list["StaffAssignment"]] = relationship(
        back_populates="counter", cascade="all, delete-orphan"
    )


class StaffAssignment(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "staff_assignments"
    __table_args__ = (
        Index("ix_staff_assignments_staff_active", "staff_id", "is_active"),
    )

    staff_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    counter_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("counters.id", ondelete="CASCADE"), nullable=False, index=True
    )
    assigned_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    assigned_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    unassigned_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)

    counter: Mapped[Counter] = relationship(back_populates="assignments")

"""Idempotent database seed script for local development and demo."""

from datetime import datetime, timedelta, timezone

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.database import SessionLocal
from app.models import (
    AppointmentSlot,
    Counter,
    CounterStatus,
    CustomerProfile,
    PriorityRule,
    StaffAssignment,
    StaffProfile,
    User,
    UserRole,
)
from app.security import hash_password


def seed_database(db: Session | None = None) -> None:
    own_session = db is None
    if db is None:
        db = SessionLocal()

    try:
        # 1. Priority rules
        default_rules = [
            ("REGULAR", "Regular", 0, 10, 5, False),
            ("SENIOR", "Senior Citizen", 20, 10, 5, False),
            ("DIFFERENTLY_ABLED", "Differently Abled", 25, 10, 5, False),
            ("EMERGENCY", "Emergency / Authorized", 50, 10, 5, True),
        ]
        for code, name, weight, aging_min, aging_boost, req_ver in default_rules:
            if db.scalar(select(PriorityRule).where(PriorityRule.code == code)) is None:
                db.add(
                    PriorityRule(
                        code=code,
                        name=name,
                        weight=weight,
                        aging_minutes=aging_min,
                        aging_boost=aging_boost,
                        requires_verification=req_ver,
                        is_active=True,
                    )
                )

        # 2. Users (only if no users exist yet)
        user_count = db.scalar(select(func.count(User.id))) or 0
        if user_count == 0:
            demo_hash = hash_password("Demo123!")

            admin = User(
                name="Jamie Brooks",
                email="admin@intelliq.demo",
                password_hash=demo_hash,
                role=UserRole.ADMIN.value,
                is_active=True,
            )
            staff1 = User(
                name="Sam Reed",
                email="staff@intelliq.demo",
                password_hash=demo_hash,
                role=UserRole.STAFF.value,
                is_active=True,
            )
            staff2 = User(
                name="Mia Chen",
                email="mia@intelliq.demo",
                password_hash=demo_hash,
                role=UserRole.STAFF.value,
                is_active=True,
            )
            staff3 = User(
                name="Noah Patel",
                email="noah@intelliq.demo",
                password_hash=demo_hash,
                role=UserRole.STAFF.value,
                is_active=True,
            )
            customer = User(
                name="Alex Morgan",
                email="customer@intelliq.demo",
                password_hash=demo_hash,
                role=UserRole.CUSTOMER.value,
                is_active=True,
            )
            db.add_all([admin, staff1, staff2, staff3, customer])
            db.flush()

            db.add_all(
                [
                    StaffProfile(
                        user_id=staff1.id, employee_code="STF-001", is_available=True
                    ),
                    StaffProfile(
                        user_id=staff2.id, employee_code="STF-002", is_available=True
                    ),
                    StaffProfile(
                        user_id=staff3.id, employee_code="STF-003", is_available=True
                    ),
                    CustomerProfile(user_id=customer.id, default_priority_category="REGULAR"),
                ]
            )

            c1 = Counter(
                number=1,
                name="Express Checkout",
                service_type="express",
                status=CounterStatus.ACTIVE.value,
                staff_id=staff1.id,
            )
            c2 = Counter(
                number=2,
                name="Main Checkout",
                service_type="standard",
                status=CounterStatus.ACTIVE.value,
                staff_id=staff2.id,
            )
            c3 = Counter(
                number=3,
                name="Family Checkout",
                service_type="bulk",
                status=CounterStatus.PAUSED.value,
                staff_id=staff3.id,
            )
            db.add_all([c1, c2, c3])
            db.flush()

            db.add_all(
                [
                    StaffAssignment(
                        staff_id=staff1.id,
                        counter_id=c1.id,
                        assigned_by=admin.id,
                        is_active=True,
                    ),
                    StaffAssignment(
                        staff_id=staff2.id,
                        counter_id=c2.id,
                        assigned_by=admin.id,
                        is_active=True,
                    ),
                    StaffAssignment(
                        staff_id=staff3.id,
                        counter_id=c3.id,
                        assigned_by=admin.id,
                        is_active=True,
                    ),
                ]
            )

            now = datetime.now(timezone.utc)
            for offset_h in (0, 1, 2):
                db.add(
                    AppointmentSlot(
                        counter_id=c2.id,
                        service_type="standard",
                        start_time=now + timedelta(hours=offset_h),
                        end_time=now + timedelta(hours=offset_h + 1),
                        capacity=5,
                        booked_count=0,
                        status="OPEN",
                    )
                )

        db.commit()
    finally:
        if own_session:
            db.close()


if __name__ == "__main__":
    seed_database()
    print("Database seeded successfully.")

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Counter, CounterStatus, StaffProfile, User, UserRole
from app.schemas.admin import AllocationRecommendation
from app.services.prediction_engine import estimate_dynamic_wait_minutes
from app.services.queue_engine import ordered_active_tokens


def generate_allocation_recommendations(
    db: Session,
    queue_threshold: int = 3,
    wait_threshold_min: int = 8,
) -> list[AllocationRecommendation]:
    """Recommend counter openings and available staff assignments for admin confirmation."""
    counters = db.scalars(select(Counter).order_by(Counter.number.asc())).all()
    staff_users = db.scalars(
        select(User).where(
            User.role == UserRole.STAFF.value, User.is_active.is_(True)
        )
    ).all()

    assigned_staff_ids = {c.staff_id for c in counters if c.staff_id is not None}
    available_staff: list[User] = []
    for s in staff_users:
        if s.id in assigned_staff_ids:
            continue
        profile = db.scalar(select(StaffProfile).where(StaffProfile.user_id == s.id))
        if profile is not None and not profile.is_available:
            continue
        available_staff.append(s)

    recommendations: list[AllocationRecommendation] = []
    overloaded_counters: list[tuple[Counter, int, int]] = []

    for c in counters:
        queue = ordered_active_tokens(db, c.id)
        est_wait = (
            estimate_dynamic_wait_minutes(
                db, c, queue, items_count=1, service_type=c.service_type
            )
            or 0
        )
        if c.status == CounterStatus.ACTIVE.value:
            if c.staff_id is None and len(queue) > 0:
                staff_pick = available_staff.pop(0) if available_staff else None
                recommendations.append(
                    AllocationRecommendation(
                        action="ASSIGN_STAFF",
                        priority="HIGH",
                        counter_id=c.id,
                        counter_name=c.name,
                        suggested_staff_id=staff_pick.id if staff_pick else None,
                        suggested_staff_name=staff_pick.name if staff_pick else None,
                        reason=(
                            f"{c.name} has {len(queue)} active token(s) with no staff assigned."
                        ),
                    )
                )
            if len(queue) >= queue_threshold or est_wait >= wait_threshold_min:
                overloaded_counters.append((c, len(queue), est_wait))

    if overloaded_counters:
        paused = [c for c in counters if c.status == CounterStatus.PAUSED.value]
        for pc in paused:
            staff_pick = (
                db.get(User, pc.staff_id)
                if pc.staff_id
                else (available_staff.pop(0) if available_staff else None)
            )
            top = overloaded_counters[0]
            recommendations.append(
                AllocationRecommendation(
                    action="OPEN_COUNTER",
                    priority="HIGH",
                    counter_id=pc.id,
                    counter_name=pc.name,
                    suggested_staff_id=staff_pick.id if staff_pick else None,
                    suggested_staff_name=staff_pick.name if staff_pick else None,
                    reason=(
                        f"{top[0].name} has {top[1]} queued (~{top[2]} min wait). "
                        f"Reopen {pc.name} to balance demand."
                    ),
                )
            )

    return recommendations

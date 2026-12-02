import json
import time
from collections import defaultdict, deque

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models import AuditLog, CustomerProfile, StaffProfile, User, UserRole
from app.schemas.auth import LoginRequest, RegisterRequest
from app.schemas.user import StaffCreateRequest, UserUpdateRequest
from app.security import create_access_token, hash_password, verify_password

# Simple in-memory sliding-window rate limiter for sensitive auth endpoints
_auth_attempts: dict[str, deque[float]] = defaultdict(deque)
RATE_LIMIT_WINDOW_SEC = 60
RATE_LIMIT_MAX_ATTEMPTS = 20


def check_rate_limit(key: str) -> None:
    now = time.monotonic()
    bucket = _auth_attempts[key]
    while bucket and now - bucket[0] > RATE_LIMIT_WINDOW_SEC:
        bucket.popleft()
    if len(bucket) >= RATE_LIMIT_MAX_ATTEMPTS:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many authentication attempts. Please wait a minute and try again.",
        )
    bucket.append(now)


def record_audit(
    db: Session,
    actor_id,
    action: str,
    entity_type: str,
    entity_id: str | None = None,
    payload: dict | None = None,
) -> None:
    db.add(
        AuditLog(
            actor_id=actor_id,
            action=action,
            entity_type=entity_type,
            entity_id=entity_id,
            payload_json=json.dumps(payload) if payload else None,
        )
    )


def register_customer(db: Session, data: RegisterRequest) -> tuple[User, str, int]:
    email_norm = data.email.strip().lower()
    existing = db.scalar(select(User).where(User.email == email_norm))
    if existing is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email already exists.",
        )

    user = User(
        name=data.name.strip(),
        email=email_norm,
        password_hash=hash_password(data.password),
        role=UserRole.CUSTOMER.value,
        is_active=True,
    )
    db.add(user)
    db.flush()

    db.add(
        CustomerProfile(
            user_id=user.id,
            phone=data.phone.strip() if data.phone else None,
        )
    )
    record_audit(db, user.id, "CUSTOMER_REGISTERED", "user", str(user.id))
    db.commit()
    db.refresh(user)

    settings = get_settings()
    token = create_access_token(str(user.id), user.role)
    return user, token, settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60


def authenticate_user(db: Session, data: LoginRequest) -> tuple[User, str, int]:
    email_norm = data.email.strip().lower()
    user = db.scalar(select(User).where(User.email == email_norm))
    if user is None or not verify_password(data.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password.",
        )
    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This account has been deactivated.",
        )

    record_audit(db, user.id, "USER_LOGIN", "user", str(user.id))
    db.commit()

    settings = get_settings()
    token = create_access_token(str(user.id), user.role)
    return user, token, settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60


def create_staff_account(
    db: Session, admin_user: User, data: StaffCreateRequest
) -> User:
    email_norm = data.email.strip().lower()
    if db.scalar(select(User).where(User.email == email_norm)) is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email already exists.",
        )
    user = User(
        name=data.name.strip(),
        email=email_norm,
        password_hash=hash_password(data.password),
        role=UserRole.STAFF.value,
        is_active=True,
    )
    db.add(user)
    db.flush()

    db.add(
        StaffProfile(
            user_id=user.id,
            employee_code=data.employee_code,
            skill_tags=data.skill_tags,
            is_available=True,
        )
    )
    record_audit(db, admin_user.id, "STAFF_CREATED", "user", str(user.id))
    db.commit()
    db.refresh(user)
    return user


def update_user_profile(
    db: Session, actor: User, target_user: User, data: UserUpdateRequest
) -> User:
    if data.name is not None:
        target_user.name = data.name.strip()
    if data.is_active is not None and actor.role == UserRole.ADMIN.value:
        target_user.is_active = data.is_active

    if target_user.customer_profile is not None:
        if data.phone is not None:
            target_user.customer_profile.phone = data.phone.strip()
        if (
            data.default_priority_category is not None
            and actor.role == UserRole.ADMIN.value
        ):
            target_user.customer_profile.default_priority_category = (
                data.default_priority_category
            )

    if target_user.staff_profile is not None and data.is_available is not None:
        target_user.staff_profile.is_available = data.is_available

    record_audit(db, actor.id, "USER_UPDATED", "user", str(target_user.id))
    db.commit()
    db.refresh(target_user)
    return target_user

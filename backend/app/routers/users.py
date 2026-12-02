import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import get_current_user, require_roles
from app.models import User, UserRole
from app.schemas.auth import UserResponse
from app.schemas.user import StaffCreateRequest, UserDirectoryItem, UserUpdateRequest
from app.services.auth_service import create_staff_account, update_user_profile

router = APIRouter(prefix="/api/users", tags=["Users"])


@router.get("", response_model=list[UserDirectoryItem])
def list_users(
    role: str | None = Query(default=None),
    _: User = Depends(require_roles(UserRole.ADMIN)),
    db: Session = Depends(get_db),
):
    stmt = select(User).order_by(User.created_at.desc())
    if role:
        stmt = stmt.where(User.role == role)
    return [UserDirectoryItem.model_validate(u) for u in db.scalars(stmt).all()]


@router.post("/staff", response_model=UserResponse, status_code=201)
def create_staff(
    payload: StaffCreateRequest,
    admin_user: User = Depends(require_roles(UserRole.ADMIN)),
    db: Session = Depends(get_db),
):
    staff = create_staff_account(db, admin_user, payload)
    return UserResponse.model_validate(staff)


@router.patch("/me", response_model=UserResponse)
def update_me(
    payload: UserUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    updated = update_user_profile(db, current_user, current_user, payload)
    return UserResponse.model_validate(updated)


@router.patch("/{user_id}", response_model=UserResponse)
def admin_update_user(
    user_id: uuid.UUID,
    payload: UserUpdateRequest,
    admin_user: User = Depends(require_roles(UserRole.ADMIN)),
    db: Session = Depends(get_db),
):
    target = db.get(User, user_id)
    if target is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="User not found."
        )
    updated = update_user_profile(db, admin_user, target, payload)
    return UserResponse.model_validate(updated)

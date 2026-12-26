import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, EmailStr, Field


class StaffCreateRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=120)
    email: EmailStr
    password: str = Field(..., min_length=8, max_length=128)
    employee_code: str | None = Field(default=None, max_length=50)
    skill_tags: str | None = Field(default=None, max_length=255)


class UserUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=120)
    is_active: bool | None = None
    phone: str | None = Field(default=None, max_length=30)
    default_priority_category: str | None = Field(default=None, max_length=40)
    is_available: bool | None = None


class UserDirectoryItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    email: str
    role: str
    is_active: bool
    created_at: datetime
    default_priority_category: str | None = None
    phone: str | None = None
    is_available: bool | None = None

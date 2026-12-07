import uuid
from datetime import datetime
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, EmailStr, Field

Email = Annotated[EmailStr, AfterValidator(str.lower)]
Role = Literal["owner", "member"]


class RegisterRequest(BaseModel):
    email: Email
    password: str = Field(min_length=8, max_length=128)
    display_name: str = Field(min_length=1, max_length=120)
    household_name: str | None = Field(default=None, max_length=120)
    invite_token: str | None = Field(default=None, max_length=255)


class LoginRequest(BaseModel):
    email: Email
    password: str = Field(max_length=128)


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    email: str
    display_name: str


class HouseholdOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    zip_code: str | None
    timezone: str


class MemberOut(BaseModel):
    user_id: uuid.UUID
    email: str
    display_name: str
    role: Role


class AuthSessionResponse(BaseModel):
    user: UserOut
    role: Role
    household: HouseholdOut
    members: list[MemberOut]


class InviteCreateRequest(BaseModel):
    invited_email: Email | None = None
    expires_in_hours: int = Field(default=168, ge=1, le=24 * 30)


class InviteCreatedResponse(BaseModel):
    invite_id: uuid.UUID
    invite_token: str
    expires_at: datetime
    invited_email: str | None


class InviteOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    invited_email: str | None
    expires_at: datetime
    created_at: datetime

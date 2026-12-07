import re
import uuid
from datetime import datetime
from typing import Annotated, Literal
from urllib.parse import urlparse

from pydantic import AfterValidator, BaseModel, ConfigDict, EmailStr, Field, field_validator

Email = Annotated[EmailStr, AfterValidator(str.lower)]
Role = Literal["owner", "member"]

ZIP_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9\- ]{1,14}[A-Za-z0-9]$|^[A-Za-z0-9]$")


def normalize_tag_list(items: list[str]) -> list[str]:
    out: list[str] = []
    for item in items:
        cleaned = item.strip().lower()
        if cleaned and cleaned not in out:
            out.append(cleaned)
    return out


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
    default_dinners_per_week: int
    default_new_meal_ratio: float
    allergies_confirmed_at: datetime | None
    allergies: list[str]
    dislikes: list[str]
    dietary_notes: str | None


class HouseholdUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    zip_code: str | None = None
    timezone: str | None = Field(default=None, max_length=64)
    default_dinners_per_week: int | None = Field(default=None, ge=1, le=7)
    default_new_meal_ratio: float | None = Field(default=None, ge=0.0, le=1.0)
    allergies: list[str] | None = Field(default=None, max_length=50)
    confirm_allergies: bool | None = None
    dislikes: list[str] | None = Field(default=None, max_length=50)
    dietary_notes: str | None = Field(default=None, max_length=1000)

    @field_validator("zip_code")
    @classmethod
    def _validate_zip(cls, value: str | None) -> str | None:
        if value is None:
            return None
        trimmed = value.strip()
        if trimmed == "":
            return ""
        if not ZIP_RE.match(trimmed) or len(trimmed) < 3 or len(trimmed) > 16:
            raise ValueError("Invalid ZIP/postal code")
        return trimmed

    @field_validator("allergies", "dislikes")
    @classmethod
    def _normalize_tags(cls, value: list[str] | None) -> list[str] | None:
        if value is None:
            return None
        for item in value:
            if len(item.strip()) > 80:
                raise ValueError("Items must be 80 characters or fewer")
        return normalize_tag_list(value)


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


def validate_url_template(value: str | None) -> str | None:
    if value is None:
        return None
    trimmed = value.strip()
    if trimmed == "":
        return None
    try:
        parsed = urlparse(trimmed)
        hostname = parsed.hostname
        _port = parsed.port
    except ValueError:
        raise ValueError("URL must be a valid http:// or https:// URL") from None
    if (
        parsed.scheme not in {"http", "https"}
        or not hostname
        or any(char.isspace() for char in parsed.netloc)
    ):
        raise ValueError("URL must be a valid http:// or https:// URL")
    return trimmed


UrlField = Annotated[str | None, AfterValidator(validate_url_template)]


class StorePresetOut(BaseModel):
    chain_slug: str
    name: str
    is_primary_curbside: bool
    supports_flyers: bool
    search_url_template: str | None
    note: str | None = None


class StoreCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    chain_slug: str | None = Field(default=None, max_length=64)
    is_primary_curbside: bool = False
    supports_flyers: bool = True
    search_url_template: UrlField = None
    sort_order: int = 0

    @field_validator("chain_slug")
    @classmethod
    def _validate_slug(cls, value: str | None) -> str | None:
        if value is None:
            return None
        slug = value.strip().lower()
        if not re.fullmatch(r"[a-z0-9][a-z0-9_\-]*", slug):
            raise ValueError("Invalid chain_slug")
        return slug[:64]


class StoreBulkCreateRequest(BaseModel):
    stores: list[StoreCreateRequest] = Field(max_length=25)


class StoreUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    chain_slug: str | None = Field(default=None, max_length=64)
    is_primary_curbside: bool | None = None
    supports_flyers: bool | None = None
    search_url_template: UrlField = None
    clear_search_url_template: bool = False
    sort_order: int | None = None

    @field_validator("chain_slug")
    @classmethod
    def _validate_slug(cls, value: str | None) -> str | None:
        return StoreCreateRequest._validate_slug(value)


class StoreOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    chain_slug: str
    is_primary_curbside: bool
    supports_flyers: bool
    search_url_template: str | None
    sort_order: int
    created_at: datetime
    updated_at: datetime


class StoreBulkCreateResponse(BaseModel):
    stores: list[StoreOut]
    created_count: int
    skipped_count: int

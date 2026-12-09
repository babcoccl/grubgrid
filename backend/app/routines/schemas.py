import math
import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.staples.schemas import canonicalize

RoutinePeriod = Literal["breakfast", "school_lunch"]


def normalize_active_days(value: list[int]) -> list[int]:
    days = sorted(set(value))
    if not days:
        raise ValueError("Select at least one active day")
    if any(day < 0 or day > 6 for day in days):
        raise ValueError("Active days must be between 0 (Sunday) and 6 (Saturday)")
    return days


class RoutineItemIn(BaseModel):
    display_name: str = Field(min_length=1, max_length=200)
    quantity: float | None = Field(default=None, gt=0)
    unit: str | None = Field(default=None, max_length=32)
    category: str = "other"
    default_store_id: uuid.UUID | None = None
    per_occurrence: bool = False
    item_role: Literal["main", "snack"] = "main"

    @field_validator("display_name")
    @classmethod
    def _strip_display_name(cls, value: str) -> str:
        stripped = " ".join(value.strip().split())
        if not stripped:
            raise ValueError("Item name is required")
        if len(canonicalize(stripped)) > 160:
            raise ValueError("Item name is too long after normalization")
        return stripped[:200]

    @field_validator("quantity")
    @classmethod
    def _fits_quantity_precision(cls, value: float | None) -> float | None:
        if value is None:
            return value
        if not math.isfinite(value) or round(value, 2) != value:
            raise ValueError("Quantity supports at most two decimal places")
        return value


class RoutineTemplateCreateRequest(BaseModel):
    period: RoutinePeriod
    title: str = Field(min_length=1, max_length=120)
    person_id: uuid.UUID | None = None
    active_days: list[int] = Field(min_length=1, max_length=7)
    is_active: bool = True
    notes: str | None = Field(default=None, max_length=500)
    items: list[RoutineItemIn] = Field(default_factory=list, max_length=50)

    @field_validator("active_days")
    @classmethod
    def _normalize_active_days(cls, value: list[int]) -> list[int]:
        return normalize_active_days(value)

    @field_validator("title")
    @classmethod
    def _strip_title(cls, value: str) -> str:
        stripped = " ".join(value.strip().split())
        if not stripped:
            raise ValueError("Title is required")
        return stripped[:120]


class RoutineTemplateUpdateRequest(BaseModel):
    period: RoutinePeriod | None = None
    title: str | None = Field(default=None, min_length=1, max_length=120)
    person_id: uuid.UUID | None = None
    active_days: list[int] | None = Field(default=None, min_length=1, max_length=7)
    is_active: bool | None = None
    notes: str | None = Field(default=None, max_length=500)
    items: list[RoutineItemIn] | None = Field(default=None, max_length=50)
    sort_order: int | None = None

    @field_validator("active_days")
    @classmethod
    def _normalize_optional_active_days(cls, value: list[int] | None) -> list[int] | None:
        return None if value is None else normalize_active_days(value)


class RoutineItemOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    canonical_name: str
    display_name: str
    quantity: float | None
    unit: str | None
    category: str
    default_store_id: uuid.UUID | None
    store_name: str | None = None
    store_slug: str | None = None
    per_occurrence: bool
    item_role: Literal["main", "snack"] = "main"
    sort_order: int


class RoutineTemplateOut(BaseModel):
    id: uuid.UUID
    period: RoutinePeriod
    title: str
    person_id: uuid.UUID | None
    person_name: str | None
    person_role: str | None
    active_days: list[int]
    is_active: bool
    notes: str | None
    external_calendar_meta: dict[str, Any]
    sort_order: int
    items: list[RoutineItemOut]
    created_at: datetime
    updated_at: datetime


class RoutinePresetItemOut(BaseModel):
    display_name: str
    quantity: float | None
    unit: str | None
    category: str
    per_occurrence: bool = False
    item_role: Literal["main", "snack"] = "main"


class RoutinePresetOut(BaseModel):
    slug: str
    period: RoutinePeriod
    title: str
    active_days: list[int]
    items: list[RoutinePresetItemOut]

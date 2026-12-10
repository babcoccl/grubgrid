import uuid
from datetime import date, datetime
from typing import Literal
from urllib.parse import urlparse

from pydantic import BaseModel, Field, field_validator

Status = Literal["needed", "have_at_home", "in_cart", "purchased"]
Cadence = Literal["weekly", "biweekly", "as_needed"]


class ShoppingListItemOut(BaseModel):
    id: uuid.UUID
    store_id: uuid.UUID | None
    store_name: str | None
    store_slug: str | None
    is_primary_curbside: bool
    store_search_url: str | None
    canonical_name: str
    display_name: str
    quantity: float | None
    unit: str | None
    quantity_display: str | None
    category: str
    source_type: str
    source_meal_ids: list[uuid.UUID]
    source_meal_titles: list[str]
    source_routine_titles: list[str] = Field(default_factory=list)
    deal_badge: str | None
    status: Status
    in_pantry: bool = False
    preferred_product_url: str | None
    preferred_product_label: str | None = None
    sort_order: int


class ShoppingListCounts(BaseModel):
    needed: int
    have_at_home: int
    in_cart: int
    purchased: int
    total: int


class ShoppingListOut(BaseModel):
    id: uuid.UUID
    meal_plan_id: uuid.UUID | None
    title: str
    week_start_date: date
    status: str
    created_at: datetime
    updated_at: datetime
    items: list[ShoppingListItemOut]
    counts: ShoppingListCounts


class CurrentShoppingListResponse(BaseModel):
    week_start_date: date
    shopping_list: ShoppingListOut | None
    pending_enrichment_count: int = 0
    failed_enrichment_count: int = 0


class ShoppingListGenerateRequest(BaseModel):
    meal_plan_id: uuid.UUID | None = None
    week_start_date: date | None = None
    include_staples: bool = True
    include_routines: bool = True
    staple_cadences: list[Cadence] = Field(
        default_factory=lambda: list[Cadence](["weekly", "biweekly", "as_needed"])
    )
    include_optional_ingredients: bool = True
    allow_staples_only: bool = False


class ShoppingListUpdateRequest(BaseModel):
    title: str | None = Field(default=None, max_length=160)
    status: Literal["draft", "ready", "completed"] | None = None


class ShoppingItemCreateRequest(BaseModel):
    display_name: str = Field(min_length=1, max_length=200)
    quantity: float | None = None
    unit: str | None = Field(default=None, max_length=32)
    category: str = "other"
    store_id: uuid.UUID | None = None


class ShoppingItemUpdateRequest(BaseModel):
    status: Status | None = None
    store_id: uuid.UUID | None = None
    display_name: str | None = Field(default=None, min_length=1, max_length=200)
    quantity: float | None = None
    unit: str | None = Field(default=None, max_length=32)
    category: str | None = None


def _default_move_statuses() -> list[Status]:
    return ["needed", "in_cart"]


class MoveStoreItemsRequest(BaseModel):
    from_store_id: uuid.UUID
    to_store_id: uuid.UUID
    statuses: list[Status] = Field(default_factory=_default_move_statuses)


def _validate_https_url(value: str) -> str:
    trimmed = value.strip()
    try:
        parsed = urlparse(trimmed)
        hostname = parsed.hostname
        _port = parsed.port
    except ValueError:
        raise ValueError("Product URL must be a valid https:// URL") from None
    if parsed.scheme != "https" or not hostname or any(char.isspace() for char in parsed.netloc):
        raise ValueError("Product URL must be a valid https:// URL")
    return trimmed


class SaveProductLinkRequest(BaseModel):
    preferred_product_url: str = Field(max_length=512)
    product_label: str | None = Field(default=None, max_length=200)
    notes: str | None = Field(default=None, max_length=300)
    mark_in_cart: bool = True
    save_to_staple: bool = True
    save_to_household: bool = True

    @field_validator("preferred_product_url")
    @classmethod
    def _validate_https_product_url(cls, value: str) -> str:
        return _validate_https_url(value)


class ProductLinkUpsertRequest(BaseModel):
    item_name: str = Field(min_length=1, max_length=160)
    store_id: uuid.UUID | None = None
    product_url: str = Field(max_length=512)
    product_label: str | None = Field(default=None, max_length=200)
    notes: str | None = Field(default=None, max_length=300)
    sync_staples: bool = True

    @field_validator("product_url")
    @classmethod
    def _validate_product_url(cls, value: str) -> str:
        return _validate_https_url(value)


class ProductLinkOut(BaseModel):
    id: uuid.UUID
    canonical_name: str
    store_id: uuid.UUID | None
    store_name: str | None
    store_slug: str | None
    product_url: str
    product_label: str | None
    notes: str | None
    created_at: datetime
    updated_at: datetime


class ShoppingListExportResponse(BaseModel):
    results: list[dict[str, object]]
    full_text: str


class DigitalCartLinkRequest(BaseModel):
    store_id: uuid.UUID
    include_in_cart: bool = False
    force_refresh: bool = False


class DigitalCartLinkResponse(BaseModel):
    provider: Literal["instacart_idp"]
    store_id: uuid.UUID
    store_name: str
    cart_url: str
    item_count: int
    cached: bool


class PersonReactionInOut(BaseModel):
    person_id: uuid.UUID
    person_name: str | None = None
    reaction: Literal["loved", "ok", "skipped"]


class MealFeedbackCreateRequest(BaseModel):
    rating: Literal["loved", "ok", "skip_for_now", "never_again"]
    notes: str | None = Field(default=None, max_length=1000)
    meal_plan_slot_id: uuid.UUID | None = None
    person_reactions: list[PersonReactionInOut] = Field(default_factory=list, max_length=20)


class MealFeedbackOut(BaseModel):
    id: uuid.UUID
    meal_id: uuid.UUID
    meal_plan_slot_id: uuid.UUID | None
    user_id: uuid.UUID | None
    user_display_name: str | None
    rating: str
    notes: str | None
    person_reactions: list[PersonReactionInOut] = Field(default_factory=list)
    created_at: datetime


class MealFeedbackCreateResponse(BaseModel):
    feedback: MealFeedbackOut
    meal_avg_rating: float
    meal_status: str


class SlotFeedbackSummaryOut(BaseModel):
    id: uuid.UUID
    rating: str
    notes: str | None
    created_at: datetime

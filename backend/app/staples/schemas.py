import uuid
from datetime import datetime
from typing import Annotated as _Ann
from typing import Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field

from app.households.schemas import validate_url_template

Category = Literal["produce", "meat", "dairy", "pantry", "frozen", "bakery", "household", "other"]
StapleGroup = Literal[
    "school_lunch",
    "breakfast",
    "pantry_core",
    "household",
    "oils_vinegars",
    "spices",
    "condiments",
    "baking_dry",
]
Cadence = Literal["weekly", "biweekly", "as_needed"]
StockMode = Literal["buy_regularly", "always_on_hand"]

UrlField = _Ann[str | None, AfterValidator(validate_url_template)]


def canonicalize(display_name: str) -> str:
    return " ".join(display_name.strip().lower().split())


class StaplePresetOut(BaseModel):
    display_name: str
    default_quantity: float | None
    default_unit: str | None
    category: Category
    staple_group: StapleGroup
    cadence: Cadence
    stock_mode: StockMode = "buy_regularly"


class StapleCreateRequest(BaseModel):
    display_name: str = Field(min_length=1, max_length=160)
    default_quantity: float | None = Field(default=None, ge=0)
    default_unit: str | None = Field(default=None, max_length=32)
    category: Category = "other"
    staple_group: StapleGroup = "pantry_core"
    cadence: Cadence = "weekly"
    stock_mode: StockMode = "buy_regularly"
    default_store_id: uuid.UUID | None = None
    is_active: bool = True
    preferred_product_url: UrlField = None
    notes: str | None = Field(default=None, max_length=2000)


class StapleBulkCreateRequest(BaseModel):
    items: list[StapleCreateRequest] = Field(max_length=100)


class StapleUpdateRequest(BaseModel):
    display_name: str | None = Field(default=None, min_length=1, max_length=160)
    default_quantity: float | None = Field(default=None, ge=0)
    default_unit: str | None = Field(default=None, max_length=32)
    category: Category | None = None
    staple_group: StapleGroup | None = None
    cadence: Cadence | None = None
    stock_mode: StockMode | None = None
    default_store_id: uuid.UUID | None = None
    clear_default_store: bool = False
    is_active: bool | None = None
    preferred_product_url: UrlField = None
    clear_preferred_product_url: bool = False
    notes: str | None = Field(default=None, max_length=2000)


class StapleOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    canonical_name: str
    display_name: str
    default_quantity: float | None
    default_unit: str | None
    category: str
    staple_group: str
    cadence: str
    stock_mode: str
    default_store_id: uuid.UUID | None
    is_active: bool
    preferred_product_url: str | None
    notes: str | None
    created_at: datetime
    updated_at: datetime


class StapleBulkCreateResponse(BaseModel):
    created: list[StapleOut]
    skipped_count: int

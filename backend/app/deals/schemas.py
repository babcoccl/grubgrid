import uuid
from datetime import date, datetime

from pydantic import BaseModel, ConfigDict, Field

from app.staples.schemas import Category


class StoreDealOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    store_id: uuid.UUID
    store_name: str
    store_slug: str
    week_start_date: date
    valid_through: date | None
    item_name: str
    normalized_ingredient: str
    sale_price_text: str
    category: str
    source_adapter: str
    is_featured: bool
    created_at: datetime
    updated_at: datetime


class WeeklyDealsResponse(BaseModel):
    week_start_date: date
    deals: list[StoreDealOut]
    last_refreshed_at: datetime | None


class DealRefreshRequest(BaseModel):
    week_start: date | None = None
    store_ids: list[uuid.UUID] | None = Field(default=None, max_length=50)
    force: bool = False


class DealRefreshResponse(BaseModel):
    week_start_date: date
    refreshed_count: int
    cached_count: int
    deals_stored: int
    warnings: list[str] = Field(default_factory=list)


class DealCreateRequest(BaseModel):
    store_id: uuid.UUID
    item_name: str = Field(min_length=1, max_length=240)
    normalized_ingredient: str | None = Field(default=None, max_length=160)
    sale_price_text: str = Field(default="On Sale", min_length=1, max_length=64)
    category: Category = "other"
    week_start_date: date | None = None
    valid_through: date | None = None
    is_featured: bool = False


class DealTextImportRequest(BaseModel):
    store_id: uuid.UUID
    raw_text: str = Field(min_length=5, max_length=12000)
    week_start_date: date | None = None


class DealImportResponse(BaseModel):
    week_start_date: date
    created: list[StoreDealOut]
    skipped_count: int


class DealUpdateRequest(BaseModel):
    is_featured: bool | None = None
    item_name: str | None = Field(default=None, min_length=1, max_length=240)
    normalized_ingredient: str | None = Field(default=None, max_length=160)
    sale_price_text: str | None = Field(default=None, min_length=1, max_length=64)
    category: Category | None = None
    valid_through: date | None = None
    clear_valid_through: bool = False


class ExtractedDeal(BaseModel):
    item_name: str = Field(min_length=1, max_length=240)
    normalized_ingredient: str | None = Field(default=None, max_length=160)
    sale_price_text: str = Field(default="On Sale", min_length=1, max_length=64)
    category: Category = "other"
    valid_through: date | None = None


class ExtractedDealsResult(BaseModel):
    deals: list[ExtractedDeal] = Field(default_factory=list, max_length=60)

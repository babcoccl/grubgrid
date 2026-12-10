import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.households.schemas import validate_url_template
from app.safety.allergens import AllergenAssessment
from app.staples.schemas import Category

MealSourceType = Literal["text_casual", "recipe_url", "ai_discovered", "meal_helper"]
MealStatus = Literal["active", "candidate", "archived", "blocked"]
EnrichmentStatus = Literal["pending", "ready", "failed"]
ComponentRole = Literal["main", "side", "kid_fork", "sauce_topping"]
PrepStyle = Literal["from_scratch", "semi_prepared", "store_bought"]
EffortLevel = Literal["quick", "medium", "project"]
MAX_INGREDIENT_QUANTITY = 99_999_999.99


class MealTags(BaseModel):
    proteins: list[str] = Field(default_factory=list, max_length=20)
    cuisines: list[str] = Field(default_factory=list, max_length=20)
    cooking_methods: list[str] = Field(default_factory=list, max_length=20)
    effort_level: EffortLevel | None = None
    summary: str | None = Field(default=None, max_length=240)

    @field_validator("proteins", "cuisines", "cooking_methods")
    @classmethod
    def _normalize(cls, value: list[str]) -> list[str]:
        out: list[str] = []
        for item in value:
            cleaned = " ".join(item.strip().lower().split())
            if cleaned and cleaned not in out:
                out.append(cleaned[:80])
        return out

    @field_validator("cooking_methods")
    @classmethod
    def _normalize_cooking_methods(cls, value: list[str]) -> list[str]:
        return [normalize_cooking_method(item) for item in value]


COOKING_METHOD_ALIASES = {
    "air fryer": "air_fryer",
    "crockpot": "slow_cooker",
    "crock pot": "slow_cooker",
    "slow cooker": "slow_cooker",
    "pressure cooker": "instant_pot",
    "instant pot": "instant_pot",
    "instapot": "instant_pot",
    "sheet pan": "sheet_pan",
    "rice cooker": "rice_cooker",
    "dutch oven": "dutch_oven",
    "cast iron": "skillet_cast_iron",
    "cast-iron skillet": "skillet_cast_iron",
    "cast iron skillet": "skillet_cast_iron",
}


def normalize_cooking_method(value: str) -> str:
    compact = " ".join(value.strip().lower().replace("-", " ").split())
    return COOKING_METHOD_ALIASES.get(compact, compact.replace(" ", "_"))


def empty_tags() -> dict[str, object]:
    return MealTags().model_dump()


class MealComponentIn(BaseModel):
    role: ComponentRole = "main"
    name: str = Field(min_length=1, max_length=200)
    prep_style: PrepStyle = "from_scratch"
    instructions: str | None = Field(default=None, max_length=4000)
    recipe_url: str | None = Field(default=None, max_length=1000)

    @field_validator("recipe_url")
    @classmethod
    def _validate_recipe_url(cls, value: str | None) -> str | None:
        return validate_url_template(value)


class MealIngredientIn(BaseModel):
    display_name: str = Field(min_length=1, max_length=200)
    quantity: float | None = Field(default=None, ge=0, le=MAX_INGREDIENT_QUANTITY, multiple_of=0.01)
    unit: str | None = Field(default=None, max_length=32)
    category: Category = "other"
    is_optional: bool = False
    for_kid_variation: bool = False
    default_store_id: uuid.UUID | None = None


class MealCreateRequest(BaseModel):
    title: str | None = Field(default=None, max_length=200)
    raw_input: str | None = Field(default=None, max_length=4000)
    source_url: str | None = Field(default=None, max_length=1000)
    source_type: MealSourceType | None = None
    prep_minutes: int | None = Field(default=None, ge=0, le=1440)
    cook_minutes: int | None = Field(default=None, ge=0, le=1440)
    pre_prep_notes: str | None = Field(default=None, max_length=4000)
    kid_variation_notes: str | None = Field(default=None, max_length=4000)
    tags: MealTags | None = None
    allergen_flags: list[str] | None = Field(default=None, max_length=30)
    components: list[MealComponentIn] | None = Field(default=None, max_length=30)
    ingredients: list[MealIngredientIn] | None = Field(default=None, max_length=100)
    auto_enrich: bool = True

    @field_validator("source_url")
    @classmethod
    def _validate_source_url(cls, value: str | None) -> str | None:
        return validate_url_template(value)

    @model_validator(mode="after")
    def _require_some_content(self) -> "MealCreateRequest":
        if not any(
            value and value.strip() for value in (self.title, self.raw_input, self.source_url)
        ):
            raise ValueError("Provide a title, meal description, or recipe URL")
        return self


class MealClipRequest(BaseModel):
    source_url: str = Field(max_length=1000)
    page_title: str | None = Field(default=None, max_length=240)
    json_ld_recipe: dict[str, Any] | None = None
    extracted_text: str | None = Field(default=None, max_length=12000)
    auto_enrich: bool = True

    @field_validator("source_url")
    @classmethod
    def _validate_clip_source_url(cls, value: str) -> str:
        validated = validate_url_template(value)
        if validated is None:
            raise ValueError("source_url must be a valid http:// or https:// URL")
        return validated

    @model_validator(mode="after")
    def _require_clipped_content(self) -> "MealClipRequest":
        if not any(
            (
                self.page_title and self.page_title.strip(),
                self.json_ld_recipe,
                self.extracted_text and self.extracted_text.strip(),
            )
        ):
            raise ValueError("Provide a page title, recipe JSON-LD, or extracted page text")
        return self


class MealBulkCreateRequest(BaseModel):
    entries: list[str] = Field(min_length=1, max_length=30)
    auto_enrich: bool = True

    @field_validator("entries")
    @classmethod
    def _validate_entries(cls, value: list[str]) -> list[str]:
        cleaned = [entry.strip() for entry in value]
        if any(not entry or len(entry) > 1000 for entry in cleaned):
            raise ValueError("Entries must be non-blank and at most 1000 characters")
        return cleaned


class MealUpdateRequest(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    raw_input: str | None = Field(default=None, max_length=12000)
    source_url: str | None = Field(default=None, max_length=1000)
    source_type: MealSourceType | None = None
    prep_minutes: int | None = Field(default=None, ge=0, le=1440)
    cook_minutes: int | None = Field(default=None, ge=0, le=1440)
    pre_prep_notes: str | None = Field(default=None, max_length=4000)
    kid_variation_notes: str | None = Field(default=None, max_length=4000)
    tags: MealTags | None = None
    allergen_flags: list[str] | None = Field(default=None, max_length=30)
    status: MealStatus | None = None
    components: list[MealComponentIn] | None = Field(default=None, max_length=30)
    ingredients: list[MealIngredientIn] | None = Field(default=None, max_length=100)

    @field_validator("source_url")
    @classmethod
    def _validate_source_url(cls, value: str | None) -> str | None:
        return validate_url_template(value)

    @model_validator(mode="after")
    def _reject_null_for_required_fields(self) -> "MealUpdateRequest":
        for field in ("title", "source_type", "status", "tags", "allergen_flags"):
            if field in self.model_fields_set and getattr(self, field) is None:
                raise ValueError(f"{field} cannot be null")
        return self


class MealComponentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    role: str
    name: str
    prep_style: str
    instructions: str | None
    recipe_url: str | None
    sort_order: int


class MealIngredientOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    canonical_name: str
    display_name: str
    quantity: float | None
    unit: str | None
    category: str
    is_optional: bool
    for_kid_variation: bool
    default_store_id: uuid.UUID | None
    sort_order: int


class MealSummaryOut(BaseModel):
    id: uuid.UUID
    title: str
    recipe_summary: str | None = None
    source_type: str
    source_url: str | None
    prep_minutes: int | None
    cook_minutes: int | None
    pre_prep_notes: str | None
    kid_variation_notes: str | None
    tags: MealTags
    allergen_flags: list[str]
    safety: AllergenAssessment
    status: str
    enrichment_status: str
    enrichment_error: str | None
    enrichment_notice: str | None = None
    ingredient_count: int
    component_count: int
    last_planned_at: datetime | None
    times_planned: int
    avg_rating: float | None
    image_url: str | None = None
    image_source: str | None = None
    image_attribution_url: str | None = None
    image_attribution_label: str | None = None
    created_at: datetime
    updated_at: datetime


class ReferenceRecipeOut(BaseModel):
    title: str
    url: str
    domain: str
    snippet: str | None = None


class MealDetailOut(MealSummaryOut):
    raw_input: str | None
    reference_recipes: list[ReferenceRecipeOut] = Field(default_factory=list)
    components: list[MealComponentOut]
    ingredients: list[MealIngredientOut]


class MealBulkCreateResponse(BaseModel):
    created: list[MealSummaryOut]


class ClearStockPhotosResponse(BaseModel):
    cleared_count: int


class BulkPhotoRefreshRequest(BaseModel):
    scope: Literal["missing_or_legacy", "all_non_upload"] = "missing_or_legacy"


class BulkPhotoRefreshResponse(BaseModel):
    queued_count: int
    cleared_legacy_count: int


class MealEnrichRequest(BaseModel):
    pasted_text: str | None = Field(default=None, max_length=12000)
    title_only: bool = False

    @field_validator("pasted_text")
    @classmethod
    def _validate_pasted_text(cls, value: str | None) -> str | None:
        if value is None:
            return None
        stripped = value.strip()
        if not stripped:
            raise ValueError("pasted_text cannot be blank")
        return stripped


class RetryFailedMealsResponse(BaseModel):
    queued_count: int
    meal_ids: list[uuid.UUID]

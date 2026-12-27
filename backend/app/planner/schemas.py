import uuid
from datetime import date, datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.households.schemas import HealthFocus
from app.meals.schemas import MealTags
from app.safety.allergens import AllergenAssessment
from app.shopping.schemas import SlotFeedbackSummaryOut

SlotType = Literal["planned_meal", "leftovers", "eat_out", "skip"]
OverrideSlotType = Literal["leftovers", "eat_out", "skip"]
DayOfWeek = Annotated[int, Field(ge=0, le=6)]


class MealPlanGenerateRequest(BaseModel):
    week_start_date: date | None = None
    dinners_count: int | None = Field(default=None, ge=1, le=7)
    days: list[DayOfWeek] | None = None
    new_meal_ratio: float | None = Field(default=None, ge=0.0, le=1.0)
    health_focus: HealthFocus | None = None
    slot_overrides: dict[int, OverrideSlotType] = Field(default_factory=dict)
    use_deals: bool = True
    notes: str | None = Field(default=None, max_length=500)
    replace_locked: bool = True
    avoid_current_plan: bool = True

    @field_validator("days")
    @classmethod
    def _unique_days(cls, value: list[int] | None) -> list[int] | None:
        if value is not None and len(set(value)) != len(value):
            raise ValueError("days must be unique")
        return value

    @field_validator("slot_overrides")
    @classmethod
    def _valid_override_days(
        cls, value: dict[int, OverrideSlotType]
    ) -> dict[int, OverrideSlotType]:
        if any(day < 0 or day > 6 for day in value):
            raise ValueError("slot_overrides days must be between 0 and 6")
        return value


class SlotUpdateRequest(BaseModel):
    slot_type: SlotType | None = None
    meal_id: uuid.UUID | None = None
    custom_kid_notes: str | None = Field(default=None, max_length=4000)
    custom_pre_prep_notes: str | None = Field(default=None, max_length=4000)
    reasoning_badge: str | None = Field(default=None, max_length=160)
    matched_deal_ids: list[uuid.UUID] = Field(default_factory=list, max_length=3)

    @model_validator(mode="after")
    def _reject_null_slot_type(self) -> "SlotUpdateRequest":
        if "slot_type" in self.model_fields_set and self.slot_type is None:
            raise ValueError("slot_type cannot be null")
        return self


class SlotRerollRequest(BaseModel):
    mode: Literal["any", "favorite", "new", "deal_focused"] = "any"
    notes: str | None = Field(default=None, max_length=500)


class SlimProposedNewMeal(BaseModel):
    """Fast first-pass meal choice; ingredients/instructions are enriched asynchronously."""

    model_config = ConfigDict(extra="forbid")

    title: str = Field(min_length=1, max_length=200)
    brief_description: str = Field(min_length=1, max_length=500)
    source_url: str | None = None
    prep_minutes: int | None = Field(default=None, ge=0, le=1440)
    cook_minutes: int | None = Field(default=None, ge=0, le=1440)


class _ProposalBase(BaseModel):
    model_config = ConfigDict(extra="forbid")
    existing_meal_id: uuid.UUID | None
    new_meal: SlimProposedNewMeal | None
    custom_kid_notes: str | None = None
    custom_pre_prep_notes: str | None = None
    reasoning_badge: str = Field(max_length=160)
    matched_deal_ids: list[uuid.UUID] = Field(default_factory=list, max_length=3)

    @model_validator(mode="before")
    @classmethod
    def _normalize_pre_prep_alias(cls, value: object) -> object:
        if not isinstance(value, dict) or "pre_prep_notes" not in value:
            return value
        data = dict(value)
        stray_pre_prep = data.pop("pre_prep_notes")
        if data.get("custom_pre_prep_notes") is None:
            data["custom_pre_prep_notes"] = stray_pre_prep
        return data

    @model_validator(mode="after")
    def _at_least_one_meal_choice(self) -> "_ProposalBase":
        if self.existing_meal_id is None and self.new_meal is None:
            raise ValueError("at least one of existing_meal_id or new_meal must be set")
        return self


class SlimPlannedSlotDraft(_ProposalBase):
    day_of_week: int = Field(ge=0, le=6)


class SlimPlannedWeekDraft(BaseModel):
    model_config = ConfigDict(extra="forbid")
    slots: list[SlimPlannedSlotDraft]


class SlimSingleSlotProposal(_ProposalBase):
    pass


class GenerationSummary(BaseModel):
    dinners_requested: int
    favorites_count: int
    new_meals_count: int
    deals_considered: int
    warnings: list[str]

    @model_validator(mode="before")
    @classmethod
    def _fill_legacy_defaults(cls, value: object) -> object:
        if isinstance(value, dict):
            data = dict(value)
            for field in (
                "dinners_requested",
                "favorites_count",
                "new_meals_count",
                "deals_considered",
            ):
                data.setdefault(field, 0)
            data.setdefault("warnings", [])
            return data
        return value


class PlanSlotMealOut(BaseModel):
    id: uuid.UUID
    title: str
    recipe_summary: str | None = None
    source_type: str
    source_url: str | None
    status: str
    prep_minutes: int | None
    cook_minutes: int | None
    kid_variation_notes: str | None
    pre_prep_notes: str | None
    tags: MealTags
    ingredient_count: int
    enrichment_status: str
    enrichment_notice: str | None = None
    avg_rating: float | None = None
    image_url: str | None = None
    image_source: str | None = None
    image_attribution_url: str | None = None
    image_attribution_label: str | None = None


class SlotDealBadgeOut(BaseModel):
    id: uuid.UUID
    store_name: str
    item_name: str
    sale_price_text: str


class PrePrepReminderOut(BaseModel):
    slot_id: uuid.UUID
    day_of_week: int
    slot_date: date
    meal_title: str
    note: str
    schedule_label: str | None = None


class DayBreakfastOut(BaseModel):
    mode: Literal["options", "prepared_meal", "skip"]
    options_text: str | None = None
    meal_id: uuid.UUID | None = None
    meal_title: str | None = None
    is_override: bool = False


class DayPersonLunchOut(BaseModel):
    person_id: uuid.UUID | None
    person_name: str
    mode: Literal["pack", "school_plus_snacks", "off"]
    summary: str | None = None
    notes: str | None = None
    is_override: bool = False


class DayBreakfastUpdateRequest(BaseModel):
    mode: Literal["options", "prepared_meal", "skip"] = "options"
    options_text: str | None = Field(default=None, max_length=240)
    meal_id: uuid.UUID | None = None
    reset_to_default: bool = False


class DayLunchUpdateRequest(BaseModel):
    person_id: uuid.UUID | None = None
    mode: Literal["pack", "school_plus_snacks", "off"]
    notes: str | None = Field(default=None, max_length=200)


class MealPlanSlotOut(BaseModel):
    id: uuid.UUID
    day_of_week: int
    slot_date: date
    meal_period: str
    slot_type: str
    meal_id: uuid.UUID | None
    meal: PlanSlotMealOut | None
    safety: AllergenAssessment | None = None
    custom_kid_notes: str | None
    custom_pre_prep_notes: str | None
    reasoning_badge: str | None
    matched_deals: list[SlotDealBadgeOut]
    max_active_minutes: int | None = None
    schedule_label: str | None = None
    latest_feedback: "SlotFeedbackSummaryOut | None" = None
    breakfast: DayBreakfastOut | None = None
    lunches: list[DayPersonLunchOut] = Field(default_factory=list)


class MealPlanOut(BaseModel):
    id: uuid.UUID
    week_start_date: date
    status: str
    locked_at: datetime | None
    generation_summary: GenerationSummary
    slots: list[MealPlanSlotOut]
    pre_prep_reminders: list[PrePrepReminderOut] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime


class CurrentMealPlanResponse(BaseModel):
    week_start_date: date
    plan: MealPlanOut | None


class MealPlanSummaryOut(BaseModel):
    id: uuid.UUID
    week_start_date: date
    status: str
    locked_at: datetime | None
    planned_dinner_count: int
    created_at: datetime

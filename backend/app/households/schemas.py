import re
import uuid
from datetime import datetime
from typing import Annotated, Literal
from urllib.parse import urlparse

from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    EmailStr,
    Field,
    computed_field,
    field_validator,
    model_validator,
)

from app.core.config import get_settings

Email = Annotated[EmailStr, AfterValidator(str.lower)]
Role = Literal["owner", "member"]

ZIP_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9\- ]{1,14}[A-Za-z0-9]$|^[A-Za-z0-9]$")
DOMAIN_RE = re.compile(r"^[a-z0-9.-]+\.[a-z]{2,}$")
APPLIANCE_SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9_]{0,39}$")
DaySlotType = Literal["planned_meal", "leftovers", "eat_out", "skip"]
HealthFocus = Literal["flexible", "balanced", "healthy"]

NUTRITION_GOAL_LABELS: dict[str, str] = {
    "high_protein": "High-Protein",
    "veggie_forward": "Veggie-Forward",
    "whole_foods": "Whole / Minimally Processed",
    "lower_carb": "Lighter / Lower-Carb",
    "budget_friendly": "Budget-Friendly",
}

CUISINE_LABELS: dict[str, str] = {
    "american": "American",
    "italian": "Italian",
    "mexican": "Mexican / Tex-Mex",
    "asian": "Asian / Stir-Fry",
    "mediterranean": "Mediterranean / Greek",
    "indian": "Indian",
    "thai": "Thai",
    "japanese": "Japanese",
    "middle_eastern": "Middle Eastern",
    "bbq_southern": "BBQ / Southern",
    "comfort": "Comfort Food",
    "healthy_bowls": "Healthy Bowls & Salads",
    "seafood": "Seafood",
    "soups_stews": "Soups & Chili",
}


def _cuisine_key(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", value.lower())


def normalize_cuisine_slugs(items: list[str]) -> list[str]:
    aliases = {
        _cuisine_key(candidate): slug
        for slug, label in CUISINE_LABELS.items()
        for candidate in (slug, label)
    }
    aliases[_cuisine_key("American Classics")] = "american"
    out: list[str] = []
    for item in items:
        slug = aliases.get(_cuisine_key(item.strip()))
        if slug is None:
            raise ValueError("Preferred cuisines must come from the curated cuisine catalog")
        if slug not in out:
            out.append(slug)
    return out[:20]


def normalize_nutrition_goals(items: list[str]) -> list[str]:
    aliases = {
        re.sub(r"[^a-z0-9]+", "", candidate.lower()): slug
        for slug, label in NUTRITION_GOAL_LABELS.items()
        for candidate in (slug, label)
    }
    out: list[str] = []
    for item in items:
        slug = aliases.get(re.sub(r"[^a-z0-9]+", "", item.strip().lower()))
        if slug is None:
            raise ValueError("Nutrition goals must come from the curated nutrition goal catalog")
        if slug not in out:
            out.append(slug)
    return out[:10]


def normalize_appliance_slugs(items: list[str]) -> list[str]:
    out: list[str] = []
    for item in items:
        slug = re.sub(r"[^a-z0-9]+", "_", item.strip().lower()).strip("_")
        if len(slug) > 40 or not APPLIANCE_SLUG_RE.fullmatch(slug):
            raise ValueError("Appliance slugs must be 1-40 lowercase letters, numbers, or spaces")
        if slug not in out:
            out.append(slug)
    return out


def normalize_recipe_domains(domains: list[str]) -> list[str]:
    out: list[str] = []
    for entry in domains:
        raw = entry.strip().lower()
        if not raw:
            continue
        parsed = urlparse(raw if "://" in raw else f"https://{raw}")
        host = (parsed.hostname or "").removeprefix("www.")
        if not DOMAIN_RE.fullmatch(host):
            raise ValueError("Preferred recipe sites must be valid domain names")
        if host not in out:
            out.append(host)
    return out[:20]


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
    appliances: list[str]
    dislikes: list[str]
    dietary_notes: str | None
    preferred_recipe_sites: list[str] = Field(default_factory=list, max_length=20)
    preferred_cuisines: list[str] = Field(default_factory=list, max_length=20)
    enable_kid_forks: bool = True
    health_focus: HealthFocus = "balanced"
    nutrition_goals: list[str] = Field(default_factory=list, max_length=10)
    complete_meals_with_sides: bool = True
    show_breakfast_lunch_on_week: bool = True
    custom_breakfast_options: list[str] = Field(default_factory=list, max_length=12)
    custom_lunch_options: list[str] = Field(default_factory=list, max_length=12)


def _normalize_custom_options(value: list[str] | None) -> list[str] | None:
    if value is None:
        return None
    seen: set[str] = set()
    cleaned: list[str] = []
    for item in value:
        trimmed = " ".join(str(item).split())
        if not trimmed or len(trimmed) > 60:
            continue
        key = trimmed.lower()
        if key in seen:
            continue
        seen.add(key)
        cleaned.append(trimmed)
        if len(cleaned) >= 12:
            break
    return cleaned


class HouseholdUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    zip_code: str | None = None
    timezone: str | None = Field(default=None, max_length=64)
    default_dinners_per_week: int | None = Field(default=None, ge=1, le=7)
    default_new_meal_ratio: float | None = Field(default=None, ge=0.0, le=1.0)
    allergies: list[str] | None = Field(default=None, max_length=50)
    appliances: list[str] | None = Field(default=None, max_length=30)
    confirm_allergies: bool | None = None
    dislikes: list[str] | None = Field(default=None, max_length=50)
    dietary_notes: str | None = Field(default=None, max_length=1000)
    preferred_recipe_sites: list[str] | None = None
    preferred_cuisines: list[str] | None = Field(default=None, max_length=20)
    enable_kid_forks: bool | None = None
    health_focus: HealthFocus | None = None
    nutrition_goals: list[str] | None = Field(default=None, max_length=10)
    complete_meals_with_sides: bool | None = None
    show_breakfast_lunch_on_week: bool | None = None
    custom_breakfast_options: list[str] | None = Field(default=None, max_length=12)
    custom_lunch_options: list[str] | None = Field(default=None, max_length=12)

    @field_validator("custom_breakfast_options", "custom_lunch_options")
    @classmethod
    def _validate_custom_options(cls, value: list[str] | None) -> list[str] | None:
        return _normalize_custom_options(value)

    @field_validator("nutrition_goals")
    @classmethod
    def _normalize_nutrition_goals(cls, value: list[str] | None) -> list[str] | None:
        return None if value is None else normalize_nutrition_goals(value)

    @field_validator("preferred_recipe_sites")
    @classmethod
    def _normalize_recipe_sites(cls, value: list[str] | None) -> list[str] | None:
        return None if value is None else normalize_recipe_domains(value)

    @field_validator("preferred_cuisines")
    @classmethod
    def _normalize_cuisines(cls, value: list[str] | None) -> list[str] | None:
        return None if value is None else normalize_cuisine_slugs(value)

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

    @field_validator("appliances")
    @classmethod
    def _normalize_appliances(cls, value: list[str] | None) -> list[str] | None:
        return None if value is None else normalize_appliance_slugs(value)


class AppliancePresetOut(BaseModel):
    slug: str
    label: str
    category: str


class CuisinePresetOut(BaseModel):
    slug: str
    label: str


RecipeSiteCategory = Literal[
    "quick_easy",
    "healthy",
    "kid_friendly",
    "comfort_classics",
    "asian",
    "global",
]


class RecipeSitePresetOut(BaseModel):
    domain: str
    name: str
    category: RecipeSiteCategory
    category_label: str
    description: str
    vibe_tags: list[str] = Field(default_factory=list)
    cuisine_tags: list[str] = Field(default_factory=list)


class DayScheduleOut(BaseModel):
    id: uuid.UUID | None = None
    day_of_week: int = Field(ge=0, le=6)
    default_slot_type: DaySlotType
    max_active_minutes: int | None
    preferred_appliances: list[str]
    allow_pre_prep: bool
    schedule_label: str | None


class DayScheduleUpsert(BaseModel):
    day_of_week: int = Field(ge=0, le=6)
    default_slot_type: DaySlotType = "planned_meal"
    max_active_minutes: int | None = Field(default=None, ge=10, le=240)
    preferred_appliances: list[str] = Field(default_factory=list, max_length=10)
    allow_pre_prep: bool = True
    schedule_label: str | None = Field(default=None, max_length=80)

    @field_validator("preferred_appliances")
    @classmethod
    def _normalize_preferred_appliances(cls, value: list[str]) -> list[str]:
        return normalize_appliance_slugs(value)

    @field_validator("schedule_label")
    @classmethod
    def _normalize_schedule_label(cls, value: str | None) -> str | None:
        if value is None:
            return None
        label = " ".join(value.strip().split())
        return label or None


class WeeklyScheduleUpdateRequest(BaseModel):
    days: list[DayScheduleUpsert] = Field(min_length=1, max_length=7)

    @field_validator("days")
    @classmethod
    def _unique_days(cls, value: list[DayScheduleUpsert]) -> list[DayScheduleUpsert]:
        if len({day.day_of_week for day in value}) != len(value):
            raise ValueError("days must have unique day_of_week values")
        return value


class MemberOut(BaseModel):
    user_id: uuid.UUID
    email: str
    display_name: str
    role: Role


class WelcomeEasterEggOut(BaseModel):
    title: str
    message: str
    from_name: str | None = None


class AuthSessionResponse(BaseModel):
    user: UserOut
    role: Role
    household: HouseholdOut
    members: list[MemberOut]
    allow_third_party_store_logos: bool = True
    welcome_easter_egg: WelcomeEasterEggOut | None = None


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


def validate_logo_url(value: str | None) -> str | None:
    validated = validate_url_template(value)
    if validated is not None and len(validated) > 512:
        raise ValueError("URL must be 512 characters or fewer")
    return validated


UrlField = Annotated[str | None, AfterValidator(validate_url_template)]
LogoUrlField = Annotated[str | None, AfterValidator(validate_logo_url)]
CartIntegrationType = Literal["none", "instacart_idp"]
INSTACART_STORE_SLUGS = {
    "aldi",
    "bjs",
    "costco",
    "food_lion",
    "heb",
    "kroger",
    "meijer",
    "publix",
    "safeway",
    "sams_club",
    "shaws",
    "shoprite",
    "sprouts",
    "stop_and_shop",
    "target",
    "walmart",
    "wegmans",
}


def _server_configured() -> bool:
    return get_settings().instacart_configured


def cart_integration_label(chain_slug: str, integration_type: str) -> str:
    if integration_type == "instacart_idp":
        if chain_slug == "aldi":
            return "Digital Cart via Instacart (Curbside & Delivery)"
        return "Digital Cart via Instacart"
    if chain_slug == "hannaford":
        return "Manual List + Saved Product Links (Hannaford To Go API not open)"
    return "In-Store Check-Off (No Digital Cart API)"


class CartCapabilityFields(BaseModel):
    cart_integration_type: CartIntegrationType = "none"
    cart_integration_enabled: bool = False
    cart_integration_label: str = "In-Store Check-Off (No Digital Cart API)"

    @computed_field  # type: ignore[prop-decorator]
    @property
    def digital_cart_server_configured(self) -> bool:
        return _server_configured()

    @model_validator(mode="after")
    def _fill_cart_label(self) -> "CartCapabilityFields":
        if self.cart_integration_label == "In-Store Check-Off (No Digital Cart API)":
            self.cart_integration_label = cart_integration_label(
                str(getattr(self, "chain_slug", "")), self.cart_integration_type
            )
        return self


class StorePresetOut(CartCapabilityFields):
    chain_slug: str
    name: str
    is_primary_curbside: bool
    supports_flyers: bool
    search_url_template: str | None
    logo_url: str | None = None
    note: str | None = None


class StoreCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    chain_slug: str | None = Field(default=None, max_length=64)
    is_primary_curbside: bool = False
    supports_flyers: bool = True
    search_url_template: UrlField = None
    logo_url: LogoUrlField = None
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
    logo_url: LogoUrlField = None
    clear_search_url_template: bool = False
    cart_integration_enabled: bool | None = None
    external_retailer_key: str | None = Field(default=None, max_length=120)
    clear_external_retailer_key: bool = False
    sort_order: int | None = None

    @field_validator("chain_slug")
    @classmethod
    def _validate_slug(cls, value: str | None) -> str | None:
        return StoreCreateRequest._validate_slug(value)


class StoreOut(CartCapabilityFields):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    chain_slug: str
    is_primary_curbside: bool
    supports_flyers: bool
    search_url_template: str | None
    logo_url: str | None = None
    external_retailer_key: str | None = None
    sort_order: int
    created_at: datetime
    updated_at: datetime


class StoreBulkCreateResponse(BaseModel):
    stores: list[StoreOut]
    created_count: int
    skipped_count: int


class CompanionTokenCreateRequest(BaseModel):
    label: str = Field(min_length=1, max_length=120)

    @field_validator("label")
    @classmethod
    def _strip_label(cls, value: str) -> str:
        stripped = " ".join(value.strip().split())
        if not stripped:
            raise ValueError("Label cannot be blank")
        return stripped


class CompanionTokenCreatedResponse(BaseModel):
    id: uuid.UUID
    label: str
    token_prefix: str
    token: str
    created_at: datetime


class CompanionTokenOut(BaseModel):
    id: uuid.UUID
    label: str
    token_prefix: str
    user_display_name: str
    last_used_at: datetime | None
    created_at: datetime


PersonRole = Literal["adult", "kid"]


def _normalize_person_tags(value: list[str] | None) -> list[str] | None:
    if value is None:
        return None
    for item in value:
        if len(item.strip()) > 80:
            raise ValueError("Items must be 80 characters or fewer")
    return normalize_tag_list(value)


class HouseholdPersonCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    role: PersonRole = "kid"
    linked_user_id: uuid.UUID | None = None
    allergies: list[str] = Field(default_factory=list, max_length=50)
    block_household_plan: bool = False
    dislikes: list[str] = Field(default_factory=list, max_length=50)
    likes: list[str] = Field(default_factory=list, max_length=50)
    notes: str | None = Field(default=None, max_length=500)
    sort_order: int = 0

    @field_validator("allergies", "dislikes", "likes")
    @classmethod
    def _normalize_lists(cls, value: list[str]) -> list[str]:
        normalized = _normalize_person_tags(value)
        return normalized or []

    @field_validator("name")
    @classmethod
    def _strip_name(cls, value: str) -> str:
        stripped = " ".join(value.strip().split())
        if not stripped:
            raise ValueError("Name is required")
        return stripped[:80]


class HouseholdPersonUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    role: PersonRole | None = None
    linked_user_id: uuid.UUID | None = None
    clear_linked_user: bool = False
    allergies: list[str] | None = Field(default=None, max_length=50)
    block_household_plan: bool | None = None
    dislikes: list[str] | None = Field(default=None, max_length=50)
    likes: list[str] | None = Field(default=None, max_length=50)
    notes: str | None = Field(default=None, max_length=500)
    is_active: bool | None = None
    sort_order: int | None = None

    @field_validator("allergies", "dislikes", "likes")
    @classmethod
    def _normalize_lists(cls, value: list[str] | None) -> list[str] | None:
        return _normalize_person_tags(value)

    @field_validator("name")
    @classmethod
    def _strip_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        stripped = " ".join(value.strip().split())
        if not stripped:
            raise ValueError("Name is required")
        return stripped[:80]


class HouseholdPersonOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    household_id: uuid.UUID
    name: str
    role: str
    linked_user_id: uuid.UUID | None
    allergies: list[str]
    block_household_plan: bool
    dislikes: list[str]
    likes: list[str]
    notes: str | None
    is_active: bool
    sort_order: int
    created_at: datetime
    updated_at: datetime

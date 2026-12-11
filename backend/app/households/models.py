import uuid
from datetime import datetime
from typing import Any, Literal, cast

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base, TenantMixin, TimestampMixin


class User(TimestampMixin, Base):
    __tablename__ = "users"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True)
    password_hash: Mapped[str] = mapped_column(String(255))
    display_name: Mapped[str] = mapped_column(String(120))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default=text("true"))


class Household(TimestampMixin, Base):
    __tablename__ = "households"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(120))
    zip_code: Mapped[str | None] = mapped_column(String(16))
    timezone: Mapped[str] = mapped_column(
        String(64), default="America/New_York", server_default="America/New_York"
    )
    default_dinners_per_week: Mapped[int] = mapped_column(Integer, default=5, server_default="5")
    default_new_meal_ratio: Mapped[float] = mapped_column(
        Float, default=0.35, server_default="0.35"
    )
    allergies_confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    allergies: Mapped[list[Any]] = mapped_column(
        JSONB, default=list, server_default=text("'[]'::jsonb")
    )
    appliances: Mapped[list[Any]] = mapped_column(
        JSONB,
        default=lambda: ["oven", "stovetop", "sheet_pan", "microwave"],
        server_default=text('\'["oven", "stovetop", "sheet_pan", "microwave"]\'::jsonb'),
    )
    dislikes: Mapped[list[Any]] = mapped_column(
        JSONB, default=list, server_default=text("'[]'::jsonb")
    )
    dietary_notes: Mapped[str | None] = mapped_column(Text)
    settings_json: Mapped[dict[str, Any]] = mapped_column(
        JSONB, default=dict, server_default=text("'{}'::jsonb")
    )
    profile_json: Mapped[dict[str, Any] | None] = mapped_column(JSONB, nullable=True)
    profile_updated_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    @property
    def preferred_recipe_sites(self) -> list[str]:
        value = (self.settings_json or {}).get("preferred_recipe_sites", [])
        return [str(item) for item in value] if isinstance(value, list) else []

    @property
    def preferred_cuisines(self) -> list[str]:
        value = (self.settings_json or {}).get("preferred_cuisines", [])
        return [str(item) for item in value] if isinstance(value, list) else []

    @property
    def enable_kid_forks(self) -> bool:
        value = (self.settings_json or {}).get("enable_kid_forks", True)
        return bool(value) if isinstance(value, bool) else True

    @property
    def show_breakfast_lunch_on_week(self) -> bool:
        value = (self.settings_json or {}).get("show_breakfast_lunch_on_week", True)
        return bool(value) if isinstance(value, bool) else True

    @property
    def custom_breakfast_options(self) -> list[str]:
        value = (self.settings_json or {}).get("custom_breakfast_options", [])
        return [str(item) for item in value] if isinstance(value, list) else []

    @property
    def custom_lunch_options(self) -> list[str]:
        value = (self.settings_json or {}).get("custom_lunch_options", [])
        return [str(item) for item in value] if isinstance(value, list) else []

    @property
    def health_focus(self) -> Literal["flexible", "balanced", "healthy"]:
        value = (self.settings_json or {}).get("health_focus", "balanced")
        if isinstance(value, str) and value in {"flexible", "balanced", "healthy"}:
            return cast(Literal["flexible", "balanced", "healthy"], value)
        return "balanced"

    @property
    def nutrition_goals(self) -> list[str]:
        value = (self.settings_json or {}).get("nutrition_goals", [])
        return [str(item) for item in value] if isinstance(value, list) else []

    @property
    def complete_meals_with_sides(self) -> bool:
        value = (self.settings_json or {}).get("complete_meals_with_sides", True)
        return bool(value) if isinstance(value, bool) else True


class HouseholdMember(TenantMixin, Base):
    __tablename__ = "household_members"
    __table_args__ = (
        UniqueConstraint("household_id", "user_id", name="uq_household_members_household_user"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    role: Mapped[str] = mapped_column(String(32))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class HouseholdInvite(TenantMixin, Base):
    __tablename__ = "household_invites"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    invited_email: Mapped[str | None] = mapped_column(String(255))
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    accepted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class CompanionToken(TenantMixin, Base):
    __tablename__ = "companion_tokens"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    label: Mapped[str] = mapped_column(String(120), nullable=False)
    token_prefix: Mapped[str] = mapped_column(String(16), nullable=False)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class HouseholdPerson(TenantMixin, TimestampMixin, Base):
    __tablename__ = "household_people"
    __table_args__ = (Index("ix_household_people_household_active", "household_id", "is_active"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    role: Mapped[str] = mapped_column(String(16), default="kid", server_default="kid")
    linked_user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), index=True
    )
    allergies: Mapped[list[Any]] = mapped_column(
        JSONB, default=list, server_default=text("'[]'::jsonb")
    )
    block_household_plan: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false")
    )
    dislikes: Mapped[list[Any]] = mapped_column(
        JSONB, default=list, server_default=text("'[]'::jsonb")
    )
    likes: Mapped[list[Any]] = mapped_column(
        JSONB, default=list, server_default=text("'[]'::jsonb")
    )
    notes: Mapped[str | None] = mapped_column(Text)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default=text("true"))
    sort_order: Mapped[int] = mapped_column(Integer, default=0, server_default="0")


class HouseholdDaySchedule(TenantMixin, TimestampMixin, Base):
    __tablename__ = "household_day_schedules"
    __table_args__ = (
        UniqueConstraint(
            "household_id", "day_of_week", name="uq_household_day_schedules_household_day"
        ),
        CheckConstraint(
            "day_of_week >= 0 AND day_of_week <= 6", name="ck_household_day_schedules_day_range"
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    day_of_week: Mapped[int] = mapped_column(Integer, nullable=False)
    default_slot_type: Mapped[str] = mapped_column(
        String(24), default="planned_meal", server_default="planned_meal", nullable=False
    )
    max_active_minutes: Mapped[int | None] = mapped_column(Integer)
    preferred_appliances: Mapped[list[Any]] = mapped_column(
        JSONB, default=list, server_default=text("'[]'::jsonb"), nullable=False
    )
    allow_pre_prep: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default=text("true"), nullable=False
    )
    schedule_label: Mapped[str | None] = mapped_column(String(80))


class HouseholdStore(TenantMixin, TimestampMixin, Base):
    __tablename__ = "household_stores"
    __table_args__ = (
        UniqueConstraint("household_id", "chain_slug", name="uq_household_stores_household_slug"),
        Index(
            "uq_household_stores_primary_curbside",
            "household_id",
            unique=True,
            postgresql_where=text("is_primary_curbside"),
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(120))
    chain_slug: Mapped[str] = mapped_column(String(64))
    is_primary_curbside: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false")
    )
    supports_flyers: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default=text("true")
    )
    search_url_template: Mapped[str | None] = mapped_column(String(512))
    logo_url: Mapped[str | None] = mapped_column(String(512))
    cart_integration_type: Mapped[str] = mapped_column(
        String(32), default="none", server_default="none", nullable=False
    )
    cart_integration_enabled: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false"), nullable=False
    )
    external_retailer_key: Mapped[str | None] = mapped_column(String(120))
    sort_order: Mapped[int] = mapped_column(Integer, default=0, server_default="0")

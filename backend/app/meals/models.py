import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import (
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base, TenantMixin, TimestampMixin

MEAL_SOURCE_URL_MAX_LENGTH = 1000


class Meal(TenantMixin, TimestampMixin, Base):
    __tablename__ = "meals"
    __table_args__ = (Index("ix_meals_household_status", "household_id", "status"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    title: Mapped[str] = mapped_column(String(200))
    source_type: Mapped[str] = mapped_column(
        String(32), default="text_casual", server_default="text_casual"
    )
    source_url: Mapped[str | None] = mapped_column(String(MEAL_SOURCE_URL_MAX_LENGTH))
    raw_input: Mapped[str | None] = mapped_column(Text)
    prep_minutes: Mapped[int | None] = mapped_column(Integer)
    cook_minutes: Mapped[int | None] = mapped_column(Integer)
    pre_prep_notes: Mapped[str | None] = mapped_column(Text)
    kid_variation_notes: Mapped[str | None] = mapped_column(Text)
    tags: Mapped[dict[str, Any]] = mapped_column(
        JSONB, default=dict, server_default=text("'{}'::jsonb")
    )
    allergen_flags: Mapped[list[Any]] = mapped_column(
        JSONB, default=list, server_default=text("'[]'::jsonb")
    )
    reference_recipes: Mapped[list[Any]] = mapped_column(
        JSONB, default=list, server_default=text("'[]'::jsonb"), nullable=False
    )
    safety_metadata: Mapped[dict[str, Any]] = mapped_column(
        JSONB, default=dict, server_default=text("'{}'::jsonb")
    )
    safety_checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    status: Mapped[str] = mapped_column(String(24), default="active", server_default="active")
    enrichment_status: Mapped[str] = mapped_column(
        String(24), default="ready", server_default="ready"
    )
    enrichment_error: Mapped[str | None] = mapped_column(Text)
    enrichment_skip_url_fetch: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false")
    )
    last_planned_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    times_planned: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    avg_rating: Mapped[float | None] = mapped_column(Float)
    image_storage_key: Mapped[str | None] = mapped_column(String(255))
    image_content_type: Mapped[str | None] = mapped_column(String(64))
    image_source: Mapped[str | None] = mapped_column(String(32))
    image_source_id: Mapped[str | None] = mapped_column(String(64))
    image_attribution_url: Mapped[str | None] = mapped_column(String(1000))
    image_attribution_label: Mapped[str | None] = mapped_column(String(160))


class MealComponent(TenantMixin, Base):
    __tablename__ = "meal_components"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    meal_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("meals.id", ondelete="CASCADE"), index=True, nullable=False
    )
    role: Mapped[str] = mapped_column(String(32))
    name: Mapped[str] = mapped_column(String(200))
    prep_style: Mapped[str] = mapped_column(
        String(32), default="from_scratch", server_default="from_scratch"
    )
    instructions: Mapped[str | None] = mapped_column(Text)
    recipe_url: Mapped[str | None] = mapped_column(String(1000))
    sort_order: Mapped[int] = mapped_column(Integer, default=0, server_default="0")


class MealIngredient(TenantMixin, Base):
    __tablename__ = "meal_ingredients"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    meal_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("meals.id", ondelete="CASCADE"), index=True, nullable=False
    )
    canonical_name: Mapped[str] = mapped_column(String(160))
    display_name: Mapped[str] = mapped_column(String(200))
    quantity: Mapped[float | None] = mapped_column(Numeric(10, 2))
    unit: Mapped[str | None] = mapped_column(String(32))
    category: Mapped[str] = mapped_column(String(32), default="other", server_default="other")
    is_optional: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))
    for_kid_variation: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false")
    )
    default_store_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("household_stores.id", ondelete="SET NULL"), index=True
    )
    sort_order: Mapped[int] = mapped_column(Integer, default=0, server_default="0")


class MealFeedback(TenantMixin, Base):
    __tablename__ = "meal_feedback"
    __table_args__ = (Index("ix_meal_feedback_household_meal", "household_id", "meal_id"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    meal_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("meals.id", ondelete="CASCADE"), index=True, nullable=False
    )
    meal_plan_slot_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("meal_plan_slots.id", ondelete="SET NULL"), index=True
    )
    user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    rating: Mapped[str] = mapped_column(String(24), nullable=False)
    notes: Mapped[str | None] = mapped_column(Text)
    person_reactions: Mapped[list[Any]] = mapped_column(
        JSONB, default=list, server_default=text("'[]'::jsonb")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

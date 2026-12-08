import uuid
from datetime import date, datetime
from typing import Any

from sqlalchemy import (
    Date,
    DateTime,
    ForeignKey,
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


class MealPlan(TenantMixin, TimestampMixin, Base):
    __tablename__ = "meal_plans"
    __table_args__ = (
        UniqueConstraint("household_id", "week_start_date", name="uq_meal_plans_household_week"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    week_start_date: Mapped[date] = mapped_column(Date, nullable=False)
    status: Mapped[str] = mapped_column(String(24), default="draft", server_default="draft")
    locked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    generation_summary: Mapped[dict[str, Any]] = mapped_column(
        JSONB, default=dict, server_default=text("'{}'::jsonb")
    )


class MealPlanSlot(TenantMixin, TimestampMixin, Base):
    __tablename__ = "meal_plan_slots"
    __table_args__ = (
        UniqueConstraint(
            "meal_plan_id",
            "day_of_week",
            "meal_period",
            name="uq_meal_plan_slots_plan_day_period",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    meal_plan_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("meal_plans.id", ondelete="CASCADE"), index=True, nullable=False
    )
    day_of_week: Mapped[int] = mapped_column(Integer, nullable=False)
    meal_period: Mapped[str] = mapped_column(String(24), default="dinner", server_default="dinner")
    slot_type: Mapped[str] = mapped_column(
        String(24), default="planned_meal", server_default="planned_meal"
    )
    meal_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("meals.id", ondelete="SET NULL"), index=True
    )
    custom_kid_notes: Mapped[str | None] = mapped_column(Text)
    custom_pre_prep_notes: Mapped[str | None] = mapped_column(Text)
    reasoning_badge: Mapped[str | None] = mapped_column(String(160))
    matched_deal_ids: Mapped[list[Any]] = mapped_column(
        JSONB, default=list, server_default=text("'[]'::jsonb")
    )


class RecipeDomainCooldown(Base):
    """Global operational scrape-health cache: bare hostnames + status codes only.

    Intentionally non-tenant: never stores full URLs, query parameters, or
    household/user identifiers.
    """

    __tablename__ = "recipe_domain_cooldowns"

    domain: Mapped[str] = mapped_column(String(255), primary_key=True)
    last_status_code: Mapped[int | None] = mapped_column(Integer)
    failure_count: Mapped[int] = mapped_column(Integer, default=1, server_default="1")
    blocked_until: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, index=True
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

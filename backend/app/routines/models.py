import uuid
from typing import Any

from sqlalchemy import Boolean, ForeignKey, Index, Integer, Numeric, String, Text, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base, TenantMixin, TimestampMixin


class RoutineMealTemplate(TenantMixin, TimestampMixin, Base):
    __tablename__ = "routine_meal_templates"
    __table_args__ = (
        Index("ix_routine_templates_household_active", "household_id", "is_active", "period"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    period: Mapped[str] = mapped_column(String(24), nullable=False)
    title: Mapped[str] = mapped_column(String(120), nullable=False)
    person_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("household_people.id", ondelete="SET NULL"), index=True
    )
    active_days: Mapped[list[Any]] = mapped_column(
        JSONB, default=list, server_default=text("'[1, 2, 3, 4, 5]'::jsonb"), nullable=False
    )
    is_active: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default=text("true"), nullable=False
    )
    notes: Mapped[str | None] = mapped_column(Text)
    external_calendar_meta: Mapped[dict[str, Any]] = mapped_column(
        JSONB, default=dict, server_default=text("'{}'::jsonb"), nullable=False
    )
    sort_order: Mapped[int] = mapped_column(Integer, default=0, server_default="0", nullable=False)

    items: Mapped[list["RoutineMealItem"]] = relationship(
        back_populates="template", cascade="all, delete-orphan", lazy="selectin"
    )


class RoutineMealItem(TenantMixin, Base):
    __tablename__ = "routine_meal_items"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    template_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("routine_meal_templates.id", ondelete="CASCADE"), index=True, nullable=False
    )
    canonical_name: Mapped[str] = mapped_column(String(160), nullable=False)
    display_name: Mapped[str] = mapped_column(String(200), nullable=False)
    quantity: Mapped[float | None] = mapped_column(Numeric(10, 2))
    unit: Mapped[str | None] = mapped_column(String(32))
    category: Mapped[str] = mapped_column(
        String(32), default="other", server_default="other", nullable=False
    )
    default_store_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("household_stores.id", ondelete="SET NULL"), index=True
    )
    per_occurrence: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false"), nullable=False
    )
    item_role: Mapped[str] = mapped_column(
        String(16), default="main", server_default="main", nullable=False
    )
    sort_order: Mapped[int] = mapped_column(Integer, default=0, server_default="0", nullable=False)

    template: Mapped[RoutineMealTemplate] = relationship(back_populates="items")

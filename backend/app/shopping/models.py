import uuid
from datetime import date
from typing import Any

from sqlalchemy import Date, ForeignKey, Index, Integer, Numeric, String, UniqueConstraint, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base, TenantMixin, TimestampMixin


class ShoppingList(TenantMixin, TimestampMixin, Base):
    __tablename__ = "shopping_lists"
    __table_args__ = (
        UniqueConstraint("household_id", "meal_plan_id", name="uq_shopping_lists_household_plan"),
        Index("ix_shopping_lists_household_week", "household_id", "week_start_date"),
        Index(
            "uq_shopping_lists_household_week_standalone",
            "household_id",
            "week_start_date",
            unique=True,
            postgresql_where=text("meal_plan_id IS NULL"),
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    meal_plan_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("meal_plans.id", ondelete="SET NULL"), index=True
    )
    title: Mapped[str] = mapped_column(String(160), nullable=False)
    week_start_date: Mapped[date] = mapped_column(Date, nullable=False)
    status: Mapped[str] = mapped_column(String(24), default="draft", server_default="draft")
    cart_export_cache: Mapped[dict[str, Any]] = mapped_column(
        JSONB, default=dict, server_default=text("'{}'::jsonb"), nullable=False
    )


class ShoppingListItem(TenantMixin, TimestampMixin, Base):
    __tablename__ = "shopping_list_items"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    shopping_list_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("shopping_lists.id", ondelete="CASCADE"), index=True, nullable=False
    )
    store_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("household_stores.id", ondelete="SET NULL"), index=True
    )
    canonical_name: Mapped[str] = mapped_column(String(160), nullable=False)
    display_name: Mapped[str] = mapped_column(String(200), nullable=False)
    quantity: Mapped[float | None] = mapped_column(Numeric(10, 2))
    unit: Mapped[str | None] = mapped_column(String(32))
    quantity_display: Mapped[str | None] = mapped_column(String(120))
    category: Mapped[str] = mapped_column(String(32), default="other", server_default="other")
    source_type: Mapped[str] = mapped_column(String(24), nullable=False)
    source_meal_ids: Mapped[list[Any]] = mapped_column(
        JSONB, default=list, server_default=text("'[]'::jsonb")
    )
    source_routine_titles: Mapped[list[Any]] = mapped_column(
        JSONB, default=list, server_default=text("'[]'::jsonb"), nullable=False
    )
    deal_badge: Mapped[str | None] = mapped_column(String(160))
    status: Mapped[str] = mapped_column(String(24), default="needed", server_default="needed")
    preferred_product_url: Mapped[str | None] = mapped_column(String(512))
    preferred_product_label: Mapped[str | None] = mapped_column(String(200))
    sort_order: Mapped[int] = mapped_column(Integer, default=0, server_default="0")


class HouseholdProductLink(TenantMixin, TimestampMixin, Base):
    __tablename__ = "household_product_links"
    __table_args__ = (
        Index(
            "uq_product_links_household_canonical_store",
            "household_id",
            "canonical_name",
            "store_id",
            unique=True,
            postgresql_where=text("store_id IS NOT NULL"),
        ),
        Index(
            "uq_product_links_household_canonical_default",
            "household_id",
            "canonical_name",
            unique=True,
            postgresql_where=text("store_id IS NULL"),
        ),
        Index("ix_product_links_household_canonical", "household_id", "canonical_name"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    canonical_name: Mapped[str] = mapped_column(String(160), nullable=False)
    store_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("household_stores.id", ondelete="SET NULL"), index=True
    )
    product_url: Mapped[str] = mapped_column(String(512), nullable=False)
    product_label: Mapped[str | None] = mapped_column(String(200))
    notes: Mapped[str | None] = mapped_column(String(300))

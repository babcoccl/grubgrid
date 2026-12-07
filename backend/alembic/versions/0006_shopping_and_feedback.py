"""Shopping lists, shopping list items, and meal feedback.

Revision ID: 0006
Revises: 0005
Create Date: 2026-12-07
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0006"
down_revision: str | None = "0005"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "shopping_lists",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "household_id",
            sa.Uuid(),
            sa.ForeignKey("households.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "meal_plan_id",
            sa.Uuid(),
            sa.ForeignKey("meal_plans.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("title", sa.String(160), nullable=False),
        sa.Column("week_start_date", sa.Date(), nullable=False),
        sa.Column("status", sa.String(24), server_default="draft", nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.UniqueConstraint(
            "household_id", "meal_plan_id", name="uq_shopping_lists_household_plan"
        ),
    )
    op.create_index("ix_shopping_lists_household_id", "shopping_lists", ["household_id"])
    op.create_index("ix_shopping_lists_meal_plan_id", "shopping_lists", ["meal_plan_id"])
    op.create_index(
        "ix_shopping_lists_household_week",
        "shopping_lists",
        ["household_id", "week_start_date"],
    )

    op.create_table(
        "shopping_list_items",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "household_id",
            sa.Uuid(),
            sa.ForeignKey("households.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "shopping_list_id",
            sa.Uuid(),
            sa.ForeignKey("shopping_lists.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "store_id",
            sa.Uuid(),
            sa.ForeignKey("household_stores.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("canonical_name", sa.String(160), nullable=False),
        sa.Column("display_name", sa.String(200), nullable=False),
        sa.Column("quantity", sa.Numeric(10, 2), nullable=True),
        sa.Column("unit", sa.String(32), nullable=True),
        sa.Column("quantity_display", sa.String(120), nullable=True),
        sa.Column("category", sa.String(32), server_default="other", nullable=False),
        sa.Column("source_type", sa.String(24), nullable=False),
        sa.Column(
            "source_meal_ids",
            postgresql.JSONB(),
            server_default=sa.text("'[]'::jsonb"),
            nullable=False,
        ),
        sa.Column("deal_badge", sa.String(160), nullable=True),
        sa.Column("status", sa.String(24), server_default="needed", nullable=False),
        sa.Column("preferred_product_url", sa.String(512), nullable=True),
        sa.Column("sort_order", sa.Integer(), server_default="0", nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
    )
    op.create_index("ix_shopping_list_items_household_id", "shopping_list_items", ["household_id"])
    op.create_index(
        "ix_shopping_list_items_shopping_list_id", "shopping_list_items", ["shopping_list_id"]
    )
    op.create_index("ix_shopping_list_items_store_id", "shopping_list_items", ["store_id"])

    op.create_table(
        "meal_feedback",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "household_id",
            sa.Uuid(),
            sa.ForeignKey("households.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "meal_id",
            sa.Uuid(),
            sa.ForeignKey("meals.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "meal_plan_slot_id",
            sa.Uuid(),
            sa.ForeignKey("meal_plan_slots.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "user_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("rating", sa.String(24), nullable=False),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
    )
    op.create_index("ix_meal_feedback_household_id", "meal_feedback", ["household_id"])
    op.create_index("ix_meal_feedback_meal_id", "meal_feedback", ["meal_id"])
    op.create_index("ix_meal_feedback_meal_plan_slot_id", "meal_feedback", ["meal_plan_slot_id"])
    op.create_index("ix_meal_feedback_household_meal", "meal_feedback", ["household_id", "meal_id"])


def downgrade() -> None:
    op.drop_table("meal_feedback")
    op.drop_table("shopping_list_items")
    op.drop_table("shopping_lists")

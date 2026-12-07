"""Meals corpus tables.

Revision ID: 0003
Revises: 0002
Create Date: 2026-12-07
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0003"
down_revision: str | None = "0002"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _timestamps() -> list[sa.Column]:
    return [
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
    ]


def upgrade() -> None:
    op.create_table(
        "meals",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "household_id",
            sa.Uuid(),
            sa.ForeignKey("households.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("source_type", sa.String(32), server_default="text_casual", nullable=False),
        sa.Column("source_url", sa.String(1000), nullable=True),
        sa.Column("raw_input", sa.Text(), nullable=True),
        sa.Column("prep_minutes", sa.Integer(), nullable=True),
        sa.Column("cook_minutes", sa.Integer(), nullable=True),
        sa.Column("pre_prep_notes", sa.Text(), nullable=True),
        sa.Column("kid_variation_notes", sa.Text(), nullable=True),
        sa.Column(
            "tags", postgresql.JSONB(), server_default=sa.text("'{}'::jsonb"), nullable=False
        ),
        sa.Column(
            "allergen_flags",
            postgresql.JSONB(),
            server_default=sa.text("'[]'::jsonb"),
            nullable=False,
        ),
        sa.Column("status", sa.String(24), server_default="active", nullable=False),
        sa.Column("enrichment_status", sa.String(24), server_default="ready", nullable=False),
        sa.Column("enrichment_error", sa.Text(), nullable=True),
        sa.Column("last_planned_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("times_planned", sa.Integer(), server_default="0", nullable=False),
        sa.Column("avg_rating", sa.Float(), nullable=True),
        *_timestamps(),
    )
    op.create_index("ix_meals_household_id", "meals", ["household_id"])
    op.create_index("ix_meals_household_status", "meals", ["household_id", "status"])

    op.create_table(
        "meal_components",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "household_id",
            sa.Uuid(),
            sa.ForeignKey("households.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "meal_id", sa.Uuid(), sa.ForeignKey("meals.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("role", sa.String(32), nullable=False),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("prep_style", sa.String(32), server_default="from_scratch", nullable=False),
        sa.Column("instructions", sa.Text(), nullable=True),
        sa.Column("recipe_url", sa.String(1000), nullable=True),
        sa.Column("sort_order", sa.Integer(), server_default="0", nullable=False),
    )
    op.create_index("ix_meal_components_household_id", "meal_components", ["household_id"])
    op.create_index("ix_meal_components_meal_id", "meal_components", ["meal_id"])

    op.create_table(
        "meal_ingredients",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "household_id",
            sa.Uuid(),
            sa.ForeignKey("households.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "meal_id", sa.Uuid(), sa.ForeignKey("meals.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("canonical_name", sa.String(160), nullable=False),
        sa.Column("display_name", sa.String(200), nullable=False),
        sa.Column("quantity", sa.Numeric(10, 2), nullable=True),
        sa.Column("unit", sa.String(32), nullable=True),
        sa.Column("category", sa.String(32), server_default="other", nullable=False),
        sa.Column("is_optional", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column(
            "for_kid_variation", sa.Boolean(), server_default=sa.text("false"), nullable=False
        ),
        sa.Column(
            "default_store_id",
            sa.Uuid(),
            sa.ForeignKey("household_stores.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("sort_order", sa.Integer(), server_default="0", nullable=False),
    )
    op.create_index("ix_meal_ingredients_household_id", "meal_ingredients", ["household_id"])
    op.create_index("ix_meal_ingredients_meal_id", "meal_ingredients", ["meal_id"])
    op.create_index(
        "ix_meal_ingredients_default_store_id", "meal_ingredients", ["default_store_id"]
    )


def downgrade() -> None:
    op.drop_table("meal_ingredients")
    op.drop_table("meal_components")
    op.drop_table("meals")

"""Rotating breakfast and school lunch routines.

Revision ID: 0014
Revises: 0013
Create Date: 2026-12-08
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

from alembic import op

revision: str = "0014"
down_revision: str | None = "0013"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "routine_meal_templates",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("household_id", sa.Uuid(), nullable=False),
        sa.Column("period", sa.String(length=24), nullable=False),
        sa.Column("title", sa.String(length=120), nullable=False),
        sa.Column("person_id", sa.Uuid(), nullable=True),
        sa.Column(
            "active_days",
            JSONB(),
            server_default=sa.text("'[1, 2, 3, 4, 5]'::jsonb"),
            nullable=False,
        ),
        sa.Column("is_active", sa.Boolean(), server_default=sa.text("true"), nullable=False),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column(
            "external_calendar_meta",
            JSONB(),
            server_default=sa.text("'{}'::jsonb"),
            nullable=False,
        ),
        sa.Column("sort_order", sa.Integer(), server_default="0", nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.ForeignKeyConstraint(["household_id"], ["households.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["person_id"], ["household_people.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_routine_meal_templates_household_id", "routine_meal_templates", ["household_id"]
    )
    op.create_index("ix_routine_meal_templates_person_id", "routine_meal_templates", ["person_id"])
    op.create_index(
        "ix_routine_templates_household_active",
        "routine_meal_templates",
        ["household_id", "is_active", "period"],
    )
    op.create_table(
        "routine_meal_items",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("household_id", sa.Uuid(), nullable=False),
        sa.Column("template_id", sa.Uuid(), nullable=False),
        sa.Column("canonical_name", sa.String(length=160), nullable=False),
        sa.Column("display_name", sa.String(length=200), nullable=False),
        sa.Column("quantity", sa.Numeric(10, 2), nullable=True),
        sa.Column("unit", sa.String(length=32), nullable=True),
        sa.Column("category", sa.String(length=32), server_default="other", nullable=False),
        sa.Column("default_store_id", sa.Uuid(), nullable=True),
        sa.Column("per_occurrence", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("sort_order", sa.Integer(), server_default="0", nullable=False),
        sa.ForeignKeyConstraint(["household_id"], ["households.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["template_id"], ["routine_meal_templates.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["default_store_id"], ["household_stores.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_routine_meal_items_household_id", "routine_meal_items", ["household_id"])
    op.create_index("ix_routine_meal_items_template_id", "routine_meal_items", ["template_id"])
    op.create_index(
        "ix_routine_meal_items_default_store_id", "routine_meal_items", ["default_store_id"]
    )
    op.add_column(
        "shopping_list_items",
        sa.Column(
            "source_routine_titles",
            JSONB(),
            server_default=sa.text("'[]'::jsonb"),
            nullable=False,
        ),
    )


def downgrade() -> None:
    op.drop_column("shopping_list_items", "source_routine_titles")
    op.drop_index("ix_routine_meal_items_default_store_id", table_name="routine_meal_items")
    op.drop_index("ix_routine_meal_items_template_id", table_name="routine_meal_items")
    op.drop_index("ix_routine_meal_items_household_id", table_name="routine_meal_items")
    op.drop_table("routine_meal_items")
    op.drop_index("ix_routine_templates_household_active", table_name="routine_meal_templates")
    op.drop_index("ix_routine_meal_templates_person_id", table_name="routine_meal_templates")
    op.drop_index("ix_routine_meal_templates_household_id", table_name="routine_meal_templates")
    op.drop_table("routine_meal_templates")

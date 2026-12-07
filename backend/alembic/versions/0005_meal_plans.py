"""Meal plans and dinner slots.

Revision ID: 0005
Revises: 0004
Create Date: 2026-12-07
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0005"
down_revision: str | None = "0004"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "meal_plans",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "household_id",
            sa.Uuid(),
            sa.ForeignKey("households.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("week_start_date", sa.Date(), nullable=False),
        sa.Column("status", sa.String(24), server_default="draft", nullable=False),
        sa.Column("locked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "generation_summary",
            postgresql.JSONB(),
            server_default=sa.text("'{}'::jsonb"),
            nullable=False,
        ),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.UniqueConstraint("household_id", "week_start_date", name="uq_meal_plans_household_week"),
    )
    op.create_index("ix_meal_plans_household_id", "meal_plans", ["household_id"])

    op.create_table(
        "meal_plan_slots",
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
            sa.ForeignKey("meal_plans.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("day_of_week", sa.Integer(), nullable=False),
        sa.Column("meal_period", sa.String(24), server_default="dinner", nullable=False),
        sa.Column("slot_type", sa.String(24), server_default="planned_meal", nullable=False),
        sa.Column(
            "meal_id",
            sa.Uuid(),
            sa.ForeignKey("meals.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("custom_kid_notes", sa.Text(), nullable=True),
        sa.Column("custom_pre_prep_notes", sa.Text(), nullable=True),
        sa.Column("reasoning_badge", sa.String(160), nullable=True),
        sa.Column(
            "matched_deal_ids",
            postgresql.JSONB(),
            server_default=sa.text("'[]'::jsonb"),
            nullable=False,
        ),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.UniqueConstraint(
            "meal_plan_id",
            "day_of_week",
            "meal_period",
            name="uq_meal_plan_slots_plan_day_period",
        ),
    )
    op.create_index("ix_meal_plan_slots_household_id", "meal_plan_slots", ["household_id"])
    op.create_index("ix_meal_plan_slots_meal_plan_id", "meal_plan_slots", ["meal_plan_id"])
    op.create_index("ix_meal_plan_slots_meal_id", "meal_plan_slots", ["meal_id"])


def downgrade() -> None:
    op.drop_index("ix_meal_plan_slots_meal_id", table_name="meal_plan_slots")
    op.drop_index("ix_meal_plan_slots_meal_plan_id", table_name="meal_plan_slots")
    op.drop_index("ix_meal_plan_slots_household_id", table_name="meal_plan_slots")
    op.drop_table("meal_plan_slots")
    op.drop_index("ix_meal_plans_household_id", table_name="meal_plans")
    op.drop_table("meal_plans")

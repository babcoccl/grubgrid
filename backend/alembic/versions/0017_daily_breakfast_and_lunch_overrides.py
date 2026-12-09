"""Daily breakfast and per-kid school lunch overrides.

Revision ID: 0017
Revises: 0016
Create Date: 2026-12-09
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0017"
down_revision: str | None = "0016"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "routine_meal_items",
        sa.Column("item_role", sa.String(length=16), server_default="main", nullable=False),
    )

    op.create_table(
        "meal_plan_day_breakfasts",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("household_id", sa.Uuid(), nullable=False),
        sa.Column("meal_plan_id", sa.Uuid(), nullable=False),
        sa.Column("day_of_week", sa.Integer(), nullable=False),
        sa.Column("mode", sa.String(length=24), server_default="options", nullable=False),
        sa.Column("options_text", sa.String(length=240), nullable=True),
        sa.Column("meal_id", sa.Uuid(), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.ForeignKeyConstraint(["household_id"], ["households.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["meal_plan_id"], ["meal_plans.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["meal_id"], ["meals.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("meal_plan_id", "day_of_week", name="uq_plan_day_breakfasts_plan_day"),
        sa.CheckConstraint(
            "day_of_week >= 0 AND day_of_week <= 6", name="ck_plan_day_breakfasts_day_range"
        ),
    )
    op.create_index(
        "ix_meal_plan_day_breakfasts_household_id", "meal_plan_day_breakfasts", ["household_id"]
    )
    op.create_index(
        "ix_meal_plan_day_breakfasts_meal_plan_id", "meal_plan_day_breakfasts", ["meal_plan_id"]
    )
    op.create_index("ix_meal_plan_day_breakfasts_meal_id", "meal_plan_day_breakfasts", ["meal_id"])

    op.create_table(
        "meal_plan_day_lunches",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("household_id", sa.Uuid(), nullable=False),
        sa.Column("meal_plan_id", sa.Uuid(), nullable=False),
        sa.Column("day_of_week", sa.Integer(), nullable=False),
        sa.Column("person_id", sa.Uuid(), nullable=True),
        sa.Column("mode", sa.String(length=24), server_default="pack", nullable=False),
        sa.Column("notes", sa.String(length=200), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.ForeignKeyConstraint(["household_id"], ["households.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["meal_plan_id"], ["meal_plans.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["person_id"], ["household_people.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.CheckConstraint(
            "day_of_week >= 0 AND day_of_week <= 6", name="ck_plan_day_lunches_day_range"
        ),
    )
    op.create_index(
        "ix_meal_plan_day_lunches_household_id", "meal_plan_day_lunches", ["household_id"]
    )
    op.create_index(
        "ix_meal_plan_day_lunches_meal_plan_id", "meal_plan_day_lunches", ["meal_plan_id"]
    )
    op.create_index("ix_meal_plan_day_lunches_person_id", "meal_plan_day_lunches", ["person_id"])
    op.create_index(
        "uq_plan_day_lunches_plan_day_person",
        "meal_plan_day_lunches",
        ["meal_plan_id", "day_of_week", "person_id"],
        unique=True,
        postgresql_where=sa.text("person_id IS NOT NULL"),
    )
    op.create_index(
        "uq_plan_day_lunches_plan_day_default",
        "meal_plan_day_lunches",
        ["meal_plan_id", "day_of_week"],
        unique=True,
        postgresql_where=sa.text("person_id IS NULL"),
    )


def downgrade() -> None:
    op.drop_index(
        "uq_plan_day_lunches_plan_day_default",
        table_name="meal_plan_day_lunches",
        postgresql_where=sa.text("person_id IS NULL"),
    )
    op.drop_index(
        "uq_plan_day_lunches_plan_day_person",
        table_name="meal_plan_day_lunches",
        postgresql_where=sa.text("person_id IS NOT NULL"),
    )
    op.drop_table("meal_plan_day_lunches")
    op.drop_table("meal_plan_day_breakfasts")
    op.drop_column("routine_meal_items", "item_role")

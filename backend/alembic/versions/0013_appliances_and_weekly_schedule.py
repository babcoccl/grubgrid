"""Kitchen appliances and day-of-week cooking schedules.

Revision ID: 0013
Revises: 0012
Create Date: 2026-12-08
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

from alembic import op

revision: str = "0013"
down_revision: str | None = "0012"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "households",
        sa.Column(
            "appliances",
            JSONB(),
            server_default=sa.text('\'["oven", "stovetop", "sheet_pan", "microwave"]\'::jsonb'),
            nullable=False,
        ),
    )
    op.create_table(
        "household_day_schedules",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("household_id", sa.Uuid(), nullable=False),
        sa.Column("day_of_week", sa.Integer(), nullable=False),
        sa.Column(
            "default_slot_type",
            sa.String(length=24),
            server_default="planned_meal",
            nullable=False,
        ),
        sa.Column("max_active_minutes", sa.Integer(), nullable=True),
        sa.Column(
            "preferred_appliances",
            JSONB(),
            server_default=sa.text("'[]'::jsonb"),
            nullable=False,
        ),
        sa.Column(
            "allow_pre_prep",
            sa.Boolean(),
            server_default=sa.text("true"),
            nullable=False,
        ),
        sa.Column("schedule_label", sa.String(length=80), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.CheckConstraint(
            "day_of_week >= 0 AND day_of_week <= 6",
            name="ck_household_day_schedules_day_range",
        ),
        sa.ForeignKeyConstraint(["household_id"], ["households.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "household_id", "day_of_week", name="uq_household_day_schedules_household_day"
        ),
    )
    op.create_index(
        "ix_household_day_schedules_household_id",
        "household_day_schedules",
        ["household_id"],
    )


def downgrade() -> None:
    op.drop_index("ix_household_day_schedules_household_id", table_name="household_day_schedules")
    op.drop_table("household_day_schedules")
    op.drop_column("households", "appliances")

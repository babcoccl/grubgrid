"""Stores and pantry staples tables.

Revision ID: 0002
Revises: 0001
Create Date: 2026-12-06
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0002"
down_revision: str | None = "0001"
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
        "household_stores",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "household_id",
            sa.Uuid(),
            sa.ForeignKey("households.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("chain_slug", sa.String(64), nullable=False),
        sa.Column(
            "is_primary_curbside", sa.Boolean(), server_default=sa.text("false"), nullable=False
        ),
        sa.Column("supports_flyers", sa.Boolean(), server_default=sa.text("true"), nullable=False),
        sa.Column("search_url_template", sa.String(512), nullable=True),
        sa.Column("sort_order", sa.Integer(), server_default="0", nullable=False),
        *_timestamps(),
        sa.UniqueConstraint(
            "household_id", "chain_slug", name="uq_household_stores_household_slug"
        ),
    )
    op.create_index("ix_household_stores_household_id", "household_stores", ["household_id"])

    op.create_table(
        "pantry_staples",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "household_id",
            sa.Uuid(),
            sa.ForeignKey("households.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("canonical_name", sa.String(160), nullable=False),
        sa.Column("display_name", sa.String(160), nullable=False),
        sa.Column("default_quantity", sa.Numeric(10, 2), nullable=True),
        sa.Column("default_unit", sa.String(32), nullable=True),
        sa.Column("category", sa.String(32), server_default="other", nullable=False),
        sa.Column("staple_group", sa.String(32), server_default="pantry_core", nullable=False),
        sa.Column("cadence", sa.String(16), server_default="weekly", nullable=False),
        sa.Column(
            "default_store_id",
            sa.Uuid(),
            sa.ForeignKey("household_stores.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("is_active", sa.Boolean(), server_default=sa.text("true"), nullable=False),
        sa.Column("preferred_product_url", sa.String(512), nullable=True),
        sa.Column("notes", sa.Text(), nullable=True),
        *_timestamps(),
        sa.UniqueConstraint(
            "household_id", "canonical_name", name="uq_pantry_staples_household_canonical"
        ),
    )
    op.create_index("ix_pantry_staples_household_id", "pantry_staples", ["household_id"])
    op.create_index("ix_pantry_staples_default_store_id", "pantry_staples", ["default_store_id"])


def downgrade() -> None:
    op.drop_table("pantry_staples")
    op.drop_table("household_stores")

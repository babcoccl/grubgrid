"""Store deals (weekly flyers) table.

Revision ID: 0004
Revises: 0003
Create Date: 2026-12-07
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0004"
down_revision: str | None = "0003"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "store_deals",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "household_id",
            sa.Uuid(),
            sa.ForeignKey("households.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "store_id",
            sa.Uuid(),
            sa.ForeignKey("household_stores.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("week_start_date", sa.Date(), nullable=False),
        sa.Column("valid_through", sa.Date(), nullable=True),
        sa.Column("item_name", sa.String(240), nullable=False),
        sa.Column("normalized_ingredient", sa.String(160), nullable=False),
        sa.Column("sale_price_text", sa.String(64), nullable=False),
        sa.Column("category", sa.String(32), server_default="other", nullable=False),
        sa.Column("source_adapter", sa.String(32), nullable=False),
        sa.Column("is_featured", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column(
            "raw_payload",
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
    )
    op.create_index("ix_store_deals_household_id", "store_deals", ["household_id"])
    op.create_index("ix_store_deals_store_id", "store_deals", ["store_id"])
    op.create_index(
        "ix_store_deals_household_week", "store_deals", ["household_id", "week_start_date"]
    )
    op.create_index(
        "ix_store_deals_household_store_week",
        "store_deals",
        ["household_id", "store_id", "week_start_date"],
    )


def downgrade() -> None:
    op.drop_index("ix_store_deals_household_store_week", table_name="store_deals")
    op.drop_index("ix_store_deals_household_week", table_name="store_deals")
    op.drop_index("ix_store_deals_store_id", table_name="store_deals")
    op.drop_index("ix_store_deals_household_id", table_name="store_deals")
    op.drop_table("store_deals")

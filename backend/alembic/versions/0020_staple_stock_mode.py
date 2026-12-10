"""Pantry staple stock_mode: buy_regularly vs always_on_hand.

Revision ID: 0020
Revises: 0019
Create Date: 2026-12-10
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0020"
down_revision: str | None = "0019"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "pantry_staples",
        sa.Column(
            "stock_mode",
            sa.String(length=24),
            server_default="buy_regularly",
            nullable=False,
        ),
    )
    op.create_check_constraint(
        "ck_pantry_staples_stock_mode",
        "pantry_staples",
        "stock_mode IN ('buy_regularly', 'always_on_hand')",
    )


def downgrade() -> None:
    op.drop_constraint("ck_pantry_staples_stock_mode", "pantry_staples", type_="check")
    op.drop_column("pantry_staples", "stock_mode")

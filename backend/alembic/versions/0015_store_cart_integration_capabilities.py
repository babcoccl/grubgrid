"""Store cart integration capabilities.

Revision ID: 0015
Revises: 0014
Create Date: 2026-12-08
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

from alembic import op

revision: str = "0015"
down_revision: str | None = "0014"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "household_stores",
        sa.Column(
            "cart_integration_type",
            sa.String(length=32),
            server_default="none",
            nullable=False,
        ),
    )
    op.add_column(
        "household_stores",
        sa.Column(
            "cart_integration_enabled",
            sa.Boolean(),
            server_default=sa.text("false"),
            nullable=False,
        ),
    )
    op.add_column(
        "household_stores",
        sa.Column("external_retailer_key", sa.String(length=120), nullable=True),
    )
    op.add_column(
        "shopping_lists",
        sa.Column(
            "cart_export_cache",
            JSONB(),
            server_default=sa.text("'{}'::jsonb"),
            nullable=False,
        ),
    )
    op.execute(
        """
        UPDATE household_stores
        SET cart_integration_type = 'instacart_idp', cart_integration_enabled = true
        WHERE chain_slug IN ('aldi', 'costco', 'target', 'walmart', 'shaws')
        """
    )
    op.execute(
        """
        UPDATE household_stores
        SET cart_integration_type = 'none', cart_integration_enabled = false
        WHERE chain_slug NOT IN ('aldi', 'costco', 'target', 'walmart', 'shaws')
        """
    )


def downgrade() -> None:
    op.drop_column("shopping_lists", "cart_export_cache")
    op.drop_column("household_stores", "external_retailer_key")
    op.drop_column("household_stores", "cart_integration_enabled")
    op.drop_column("household_stores", "cart_integration_type")

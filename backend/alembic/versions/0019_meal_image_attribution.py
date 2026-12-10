"""Meal image attribution fields for linked recipe thumbnails.

Revision ID: 0019
Revises: 0018
Create Date: 2026-12-10
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0019"
down_revision: str | None = "0018"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "meals", sa.Column("image_attribution_url", sa.String(length=1000), nullable=True)
    )
    op.add_column(
        "meals", sa.Column("image_attribution_label", sa.String(length=160), nullable=True)
    )


def downgrade() -> None:
    op.drop_column("meals", "image_attribution_label")
    op.drop_column("meals", "image_attribution_url")

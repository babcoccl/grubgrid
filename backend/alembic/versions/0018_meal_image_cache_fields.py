"""Meal image cache fields for Pixabay/upload photography.

Revision ID: 0018
Revises: 0017
Create Date: 2026-12-09
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0018"
down_revision: str | None = "0017"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("meals", sa.Column("image_storage_key", sa.String(length=255), nullable=True))
    op.add_column("meals", sa.Column("image_content_type", sa.String(length=64), nullable=True))
    op.add_column("meals", sa.Column("image_source", sa.String(length=32), nullable=True))
    op.add_column("meals", sa.Column("image_source_id", sa.String(length=64), nullable=True))


def downgrade() -> None:
    op.drop_column("meals", "image_source_id")
    op.drop_column("meals", "image_source")
    op.drop_column("meals", "image_content_type")
    op.drop_column("meals", "image_storage_key")

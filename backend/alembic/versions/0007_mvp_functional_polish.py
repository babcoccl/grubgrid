"""MVP functional polish: flyer images and Hannaford search URL fix.

Revision ID: 0007
Revises: 0006
Create Date: 2026-12-07
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0007"
down_revision: str | None = "0006"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OLD_HANNAFORD_TEMPLATE = "https://www.hannaford.com/search/product?keyword={query}"
NEW_HANNAFORD_TEMPLATE = "https://www.hannaford.com/search?keyword={query}"


def upgrade() -> None:
    op.add_column("store_deals", sa.Column("image_url", sa.String(length=1000), nullable=True))
    op.execute(
        sa.text(
            "UPDATE household_stores "
            "SET search_url_template = :new_template "
            "WHERE chain_slug = 'hannaford' "
            "AND search_url_template = :old_template"
        ).bindparams(new_template=NEW_HANNAFORD_TEMPLATE, old_template=OLD_HANNAFORD_TEMPLATE)
    )


def downgrade() -> None:
    op.execute(
        sa.text(
            "UPDATE household_stores "
            "SET search_url_template = :old_template "
            "WHERE chain_slug = 'hannaford' "
            "AND search_url_template = :new_template"
        ).bindparams(new_template=NEW_HANNAFORD_TEMPLATE, old_template=OLD_HANNAFORD_TEMPLATE)
    )
    op.drop_column("store_deals", "image_url")

"""Household product memory links and recipe domain cooldowns.

Revision ID: 0011
Revises: 0010
Create Date: 2026-12-08
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0011"
down_revision: str | None = "0010"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "household_product_links",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("household_id", sa.Uuid(), nullable=False),
        sa.Column("canonical_name", sa.String(length=160), nullable=False),
        sa.Column("store_id", sa.Uuid(), nullable=True),
        sa.Column("product_url", sa.String(length=512), nullable=False),
        sa.Column("product_label", sa.String(length=200), nullable=True),
        sa.Column("notes", sa.String(length=300), nullable=True),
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
        sa.ForeignKeyConstraint(["household_id"], ["households.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["store_id"], ["household_stores.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        op.f("ix_household_product_links_household_id"),
        "household_product_links",
        ["household_id"],
    )
    op.create_index(
        op.f("ix_household_product_links_store_id"),
        "household_product_links",
        ["store_id"],
    )
    op.create_index(
        "uq_product_links_household_canonical_store",
        "household_product_links",
        ["household_id", "canonical_name", "store_id"],
        unique=True,
        postgresql_where=sa.text("store_id IS NOT NULL"),
    )
    op.create_index(
        "uq_product_links_household_canonical_default",
        "household_product_links",
        ["household_id", "canonical_name"],
        unique=True,
        postgresql_where=sa.text("store_id IS NULL"),
    )
    op.create_index(
        "ix_product_links_household_canonical",
        "household_product_links",
        ["household_id", "canonical_name"],
    )

    op.add_column(
        "shopping_list_items",
        sa.Column("preferred_product_label", sa.String(length=200), nullable=True),
    )

    # Backfill existing saved staple product URLs into Household Product Memory.
    op.execute(
        """
        INSERT INTO household_product_links (
            id, household_id, canonical_name, store_id, product_url, created_at, updated_at
        )
        SELECT
            gen_random_uuid(),
            household_id,
            canonical_name,
            default_store_id,
            btrim(preferred_product_url),
            now(),
            now()
        FROM pantry_staples
        WHERE preferred_product_url IS NOT NULL
          AND btrim(preferred_product_url) <> ''
        ON CONFLICT DO NOTHING
        """
    )

    op.create_table(
        "recipe_domain_cooldowns",
        sa.Column("domain", sa.String(length=255), nullable=False),
        sa.Column("last_status_code", sa.Integer(), nullable=True),
        sa.Column("failure_count", sa.Integer(), server_default="1", nullable=False),
        sa.Column("blocked_until", sa.DateTime(timezone=True), nullable=False),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("domain"),
    )
    op.create_index(
        op.f("ix_recipe_domain_cooldowns_blocked_until"),
        "recipe_domain_cooldowns",
        ["blocked_until"],
    )


def downgrade() -> None:
    op.drop_index(
        op.f("ix_recipe_domain_cooldowns_blocked_until"), table_name="recipe_domain_cooldowns"
    )
    op.drop_table("recipe_domain_cooldowns")
    op.drop_column("shopping_list_items", "preferred_product_label")
    op.drop_index("ix_product_links_household_canonical", table_name="household_product_links")
    op.drop_index(
        "uq_product_links_household_canonical_default", table_name="household_product_links"
    )
    op.drop_index(
        "uq_product_links_household_canonical_store", table_name="household_product_links"
    )
    op.drop_index(op.f("ix_household_product_links_store_id"), table_name="household_product_links")
    op.drop_index(
        op.f("ix_household_product_links_household_id"), table_name="household_product_links"
    )
    op.drop_table("household_product_links")

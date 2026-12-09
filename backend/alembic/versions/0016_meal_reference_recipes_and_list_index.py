"""Meal reference recipes and standalone shopping-list uniqueness.

Revision ID: 0016
Revises: 0015
Create Date: 2026-12-09
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

from alembic import op

revision: str = "0016"
down_revision: str | None = "0015"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "meals",
        sa.Column(
            "reference_recipes",
            JSONB(),
            server_default=sa.text("'[]'::jsonb"),
            nullable=False,
        ),
    )

    # Rare legacy databases may contain duplicate standalone weekly lists because NULL
    # meal_plan_id values do not conflict in the existing household/plan constraint.
    # Keep the newest list per household/week, move all items forward without losing
    # user data, and remove the older shells before adding the partial unique index.
    op.execute(
        """
        WITH ranked AS (
            SELECT
                id,
                household_id,
                week_start_date,
                first_value(id) OVER (
                    PARTITION BY household_id, week_start_date
                    ORDER BY created_at DESC, id DESC
                ) AS keeper_id
            FROM shopping_lists
            WHERE meal_plan_id IS NULL
        ), duplicates AS (
            SELECT id, keeper_id
            FROM ranked
            WHERE id <> keeper_id
        )
        UPDATE shopping_list_items AS item
        SET shopping_list_id = duplicates.keeper_id
        FROM duplicates
        WHERE item.shopping_list_id = duplicates.id
        """
    )
    op.execute(
        """
        WITH ranked AS (
            SELECT
                id,
                first_value(id) OVER (
                    PARTITION BY household_id, week_start_date
                    ORDER BY created_at DESC, id DESC
                ) AS keeper_id
            FROM shopping_lists
            WHERE meal_plan_id IS NULL
        )
        DELETE FROM shopping_lists AS list
        USING ranked
        WHERE list.id = ranked.id
          AND ranked.id <> ranked.keeper_id
        """
    )
    op.create_index(
        "uq_shopping_lists_household_week_standalone",
        "shopping_lists",
        ["household_id", "week_start_date"],
        unique=True,
        postgresql_where=sa.text("meal_plan_id IS NULL"),
    )


def downgrade() -> None:
    op.drop_index(
        "uq_shopping_lists_household_week_standalone",
        table_name="shopping_lists",
        postgresql_where=sa.text("meal_plan_id IS NULL"),
    )
    op.drop_column("meals", "reference_recipes")

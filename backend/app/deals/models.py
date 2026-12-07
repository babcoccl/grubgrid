import uuid
from datetime import date
from typing import Any

from sqlalchemy import Boolean, Date, ForeignKey, Index, String, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base, TenantMixin, TimestampMixin


class StoreDeal(TenantMixin, TimestampMixin, Base):
    __tablename__ = "store_deals"
    __table_args__ = (
        Index("ix_store_deals_household_week", "household_id", "week_start_date"),
        Index("ix_store_deals_household_store_week", "household_id", "store_id", "week_start_date"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    store_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("household_stores.id", ondelete="CASCADE"), index=True, nullable=False
    )
    week_start_date: Mapped[date] = mapped_column(Date, nullable=False)
    valid_through: Mapped[date | None] = mapped_column(Date)
    item_name: Mapped[str] = mapped_column(String(240), nullable=False)
    normalized_ingredient: Mapped[str] = mapped_column(String(160), nullable=False)
    sale_price_text: Mapped[str] = mapped_column(String(64), nullable=False)
    category: Mapped[str] = mapped_column(String(32), default="other", server_default="other")
    image_url: Mapped[str | None] = mapped_column(String(1000))
    source_adapter: Mapped[str] = mapped_column(String(32), nullable=False)
    is_featured: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))
    raw_payload: Mapped[dict[str, Any]] = mapped_column(
        JSONB, default=dict, server_default=text("'{}'::jsonb")
    )

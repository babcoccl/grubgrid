import uuid

from sqlalchemy import (
    Boolean,
    ForeignKey,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base, TenantMixin, TimestampMixin


class PantryStaple(TenantMixin, TimestampMixin, Base):
    __tablename__ = "pantry_staples"
    __table_args__ = (
        UniqueConstraint(
            "household_id", "canonical_name", name="uq_pantry_staples_household_canonical"
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    canonical_name: Mapped[str] = mapped_column(String(160))
    display_name: Mapped[str] = mapped_column(String(160))
    default_quantity: Mapped[float | None] = mapped_column(Numeric(10, 2))
    default_unit: Mapped[str | None] = mapped_column(String(32))
    category: Mapped[str] = mapped_column(String(32), default="other", server_default="other")
    staple_group: Mapped[str] = mapped_column(
        String(32), default="pantry_core", server_default="pantry_core"
    )
    cadence: Mapped[str] = mapped_column(String(16), default="weekly", server_default="weekly")
    stock_mode: Mapped[str] = mapped_column(
        String(24), default="buy_regularly", server_default="buy_regularly"
    )
    default_store_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("household_stores.id", ondelete="SET NULL"), index=True
    )
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default=text("true"))
    preferred_product_url: Mapped[str | None] = mapped_column(String(512))
    notes: Mapped[str | None] = mapped_column(Text)

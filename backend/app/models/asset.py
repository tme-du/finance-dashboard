import datetime as _dt
from datetime import datetime
from typing import Optional

from sqlalchemy import ForeignKey, Numeric, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base


class Asset(Base):
    """Real-world asset: property, land, a business stake, or anything else
    with a value. Planned assets are future purchases and never count toward
    net worth; owned ones count at their latest valuation."""

    __tablename__ = "assets"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(255))
    asset_type: Mapped[str] = mapped_column(String(30))  # real_estate, land, business, other
    status: Mapped[str] = mapped_column(String(20), default="planned")  # planned, owned, sold
    # Property and land get a full address; other types use the free-text location.
    address_line1: Mapped[Optional[str]] = mapped_column(String(255))
    address_line2: Mapped[Optional[str]] = mapped_column(String(255))
    city: Mapped[Optional[str]] = mapped_column(String(120))
    state: Mapped[Optional[str]] = mapped_column(String(2))
    postal_code: Mapped[Optional[str]] = mapped_column(String(10))
    location: Mapped[Optional[str]] = mapped_column(String(500))
    notes: Mapped[Optional[str]] = mapped_column(Text)

    # Planned: what it should cost and when
    target_price: Mapped[Optional[float]] = mapped_column(Numeric(14, 2))
    target_date: Mapped[Optional[_dt.date]] = mapped_column()
    # Goal saving toward the down payment (plain Integer, like Goal.linked_account_id)
    goal_id: Mapped[Optional[int]] = mapped_column()

    # Owned
    purchase_price: Mapped[Optional[float]] = mapped_column(Numeric(14, 2))
    purchase_date: Mapped[Optional[_dt.date]] = mapped_column()
    # Mortgage or land loan, tracked as a liability account
    loan_account_id: Mapped[Optional[int]] = mapped_column()

    created_at: Mapped[datetime] = mapped_column(default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(default=datetime.utcnow, onupdate=datetime.utcnow)

    valuations: Mapped[list["AssetValuation"]] = relationship(
        back_populates="asset", cascade="all, delete-orphan", order_by="AssetValuation.date"
    )


class AssetValuation(Base):
    """A dated value for an asset: the purchase price, an appraisal or an estimate."""

    __tablename__ = "asset_valuations"

    id: Mapped[int] = mapped_column(primary_key=True)
    asset_id: Mapped[int] = mapped_column(ForeignKey("assets.id", ondelete="CASCADE"), index=True)
    date: Mapped[_dt.date] = mapped_column()
    value: Mapped[float] = mapped_column(Numeric(14, 2))
    source: Mapped[str] = mapped_column(String(20), default="appraisal")  # purchase, appraisal, estimate
    note: Mapped[Optional[str]] = mapped_column(String(500))
    created_at: Mapped[datetime] = mapped_column(default=datetime.utcnow)

    asset: Mapped[Asset] = relationship(back_populates="valuations")

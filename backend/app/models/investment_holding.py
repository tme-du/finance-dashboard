from datetime import datetime
from typing import Optional

from sqlalchemy import ForeignKey, Numeric, String
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class InvestmentHolding(Base):
    __tablename__ = "investment_holdings"

    id: Mapped[int] = mapped_column(primary_key=True)
    account_id: Mapped[int] = mapped_column(ForeignKey("accounts.id"))
    security_id: Mapped[str] = mapped_column(String(100))
    ticker: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    name: Mapped[str] = mapped_column(String(255))
    type: Mapped[str] = mapped_column(String(50))  # equity, fixed income, etf, mutual fund, cash, crypto
    quantity: Mapped[float] = mapped_column(Numeric(14, 4))
    price: Mapped[float] = mapped_column(Numeric(12, 2))
    value: Mapped[float] = mapped_column(Numeric(14, 2))
    cost_basis: Mapped[Optional[float]] = mapped_column(Numeric(14, 2), nullable=True)
    gain_loss: Mapped[Optional[float]] = mapped_column(Numeric(14, 2), nullable=True)
    gain_loss_pct: Mapped[Optional[float]] = mapped_column(Numeric(8, 2), nullable=True)
    last_updated: Mapped[datetime] = mapped_column(default=datetime.utcnow)

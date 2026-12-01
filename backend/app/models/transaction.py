import datetime as _dt
from datetime import datetime
from typing import Optional

from sqlalchemy import Boolean, ForeignKey, Numeric, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base


class Transaction(Base):
    __tablename__ = "transactions"

    id: Mapped[int] = mapped_column(primary_key=True)
    account_id: Mapped[int] = mapped_column(ForeignKey("accounts.id"))
    plaid_transaction_id: Mapped[Optional[str]] = mapped_column(String(100), unique=True, index=True)
    amount: Mapped[float] = mapped_column(Numeric(12, 2))
    date: Mapped[_dt.date] = mapped_column(index=True)
    name: Mapped[str] = mapped_column(String(255))
    merchant_name: Mapped[Optional[str]] = mapped_column(String(255))
    category: Mapped[Optional[str]] = mapped_column(String(100), default="OTHER")
    subcategory: Mapped[Optional[str]] = mapped_column(String(100))
    plaid_category: Mapped[Optional[str]] = mapped_column(String(255))
    pending: Mapped[bool] = mapped_column(Boolean, default=False)
    notes: Mapped[Optional[str]] = mapped_column(Text)
    tags: Mapped[Optional[str]] = mapped_column(Text)  # stored as comma-separated or JSON
    manually_categorized: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(default=datetime.utcnow)

    account: Mapped["Account"] = relationship(back_populates="transactions")  # noqa: F821

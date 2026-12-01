from datetime import datetime
from typing import Optional

from sqlalchemy import ForeignKey, Numeric, String
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base


class Account(Base):
    __tablename__ = "accounts"

    id: Mapped[int] = mapped_column(primary_key=True)
    institution_id: Mapped[Optional[int]] = mapped_column(ForeignKey("institutions.id"), nullable=True)
    plaid_account_id: Mapped[Optional[str]] = mapped_column(String(100), unique=True, index=True, nullable=True)
    plaid_access_token: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    name: Mapped[str] = mapped_column(String(255))
    official_name: Mapped[Optional[str]] = mapped_column(String(255))
    type: Mapped[str] = mapped_column(String(50))  # checking, savings, investment, credit, loan
    subtype: Mapped[Optional[str]] = mapped_column(String(50))
    current_balance: Mapped[Optional[float]] = mapped_column(Numeric(12, 2))
    available_balance: Mapped[Optional[float]] = mapped_column(Numeric(12, 2))
    currency: Mapped[str] = mapped_column(String(10), default="USD")
    last_synced: Mapped[Optional[datetime]] = mapped_column()
    created_at: Mapped[datetime] = mapped_column(default=datetime.utcnow)
    source: Mapped[str] = mapped_column(String(20), default="plaid")  # "plaid" | "manual"
    last_updated: Mapped[Optional[datetime]] = mapped_column()
    notes: Mapped[Optional[str]] = mapped_column(String(500))
    interest_rate: Mapped[Optional[float]] = mapped_column(Numeric(6, 3))
    min_payment: Mapped[Optional[float]] = mapped_column(Numeric(10, 2))
    is_business: Mapped[bool] = mapped_column(default=False, server_default="0")
    # Which LLC a business account belongs to: an entity id from llc/data/register.json.
    company_id: Mapped[Optional[str]] = mapped_column(String(60), nullable=True)

    institution: Mapped[Optional["Institution"]] = relationship(back_populates="accounts")  # noqa: F821
    transactions: Mapped[list["Transaction"]] = relationship(back_populates="account")  # noqa: F821


def personal_transactions_only():
    """Filter clause excluding transactions of business-flagged accounts.

    Business (Homewick) activity has its own P&L view — it must not inflate
    personal income/spending aggregates. Net worth and raw transaction lists
    still include business accounts; they are the owner's assets.
    """
    from sqlalchemy import select

    from app.models.transaction import Transaction

    return Transaction.account_id.notin_(
        select(Account.id).where(Account.is_business == True)  # noqa: E712
    )

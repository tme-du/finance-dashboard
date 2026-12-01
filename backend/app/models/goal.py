import datetime as _dt
from datetime import datetime
from typing import Optional

from sqlalchemy import Numeric, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class Goal(Base):
    __tablename__ = "goals"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(255))
    description: Mapped[Optional[str]] = mapped_column(Text)
    goal_type: Mapped[str] = mapped_column(String(50))  # savings, debt_payoff, investment
    target_amount: Mapped[float] = mapped_column(Numeric(14, 2))
    current_amount: Mapped[float] = mapped_column(Numeric(14, 2), default=0)
    target_date: Mapped[Optional[_dt.date]] = mapped_column()
    status: Mapped[str] = mapped_column(String(50), default="active")  # active, completed, paused
    # Self-tracking: when set, current_amount mirrors this account's live
    # balance (plain Integer referencing accounts.id, matching codebase style).
    linked_account_id: Mapped[Optional[int]] = mapped_column()
    created_at: Mapped[datetime] = mapped_column(default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(default=datetime.utcnow, onupdate=datetime.utcnow)

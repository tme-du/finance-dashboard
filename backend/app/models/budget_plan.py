from datetime import datetime

from sqlalchemy import Float, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class BudgetPlan(Base):
    """A generated shame-free budget coach plan. Every generation is kept;
    the latest row is the active plan."""

    __tablename__ = "budget_plans"

    id: Mapped[int] = mapped_column(primary_key=True)
    monthly_income: Mapped[float] = mapped_column(Float)
    fixed_expenses: Mapped[float] = mapped_column(Float)
    spending_trigger: Mapped[str] = mapped_column(Text)
    plan_json: Mapped[str] = mapped_column(String)  # full plan as JSON (same convention as digests.content_json)
    created_at: Mapped[datetime] = mapped_column(default=datetime.utcnow)

import datetime as _dt
from typing import Optional

from pydantic import BaseModel, Field


class BudgetCreate(BaseModel):
    category: str = Field(..., max_length=50)
    monthly_limit: float = Field(..., gt=0)


class BudgetUpdate(BaseModel):
    monthly_limit: Optional[float] = Field(None, gt=0)
    is_active: Optional[bool] = None


class BudgetOut(BaseModel):
    model_config = {"from_attributes": True}

    id: int
    category: str
    monthly_limit: float
    is_active: bool
    spent_this_month: float = 0.0
    remaining: float = 0.0
    percent_used: float = 0.0
    status: str = "ON_TRACK"
    transaction_count: int = 0
    days_remaining_in_month: int = 0
    projected_spending: float = 0.0
    created_at: _dt.datetime
    updated_at: _dt.datetime


class BudgetSummaryOut(BaseModel):
    month: str
    total_budgeted: float
    total_spent: float
    total_remaining: float
    categories_on_track: int
    categories_warning: int
    categories_exceeded: int
    unbudgeted_spending: float
    unbudgeted_categories: list[dict] = []
    budgets: list[BudgetOut]

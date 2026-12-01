import datetime as _dt
from typing import Optional

from pydantic import BaseModel, Field


class GoalCreate(BaseModel):
    name: str = Field(..., max_length=255)
    description: Optional[str] = None
    goal_type: str = Field(..., pattern="^(savings|debt_payoff|investment|emergency_fund)$")
    target_amount: float = Field(..., gt=0)
    current_amount: float = Field(0, ge=0)
    target_date: Optional[_dt.date] = None
    linked_account_id: Optional[int] = None


class GoalUpdate(BaseModel):
    name: Optional[str] = Field(None, max_length=255)
    description: Optional[str] = None
    goal_type: Optional[str] = Field(None, pattern="^(savings|debt_payoff|investment|emergency_fund)$")
    target_amount: Optional[float] = Field(None, gt=0)
    current_amount: Optional[float] = Field(None, ge=0)
    target_date: Optional[_dt.date] = None
    status: Optional[str] = Field(None, pattern="^(active|completed|paused)$")
    # Explicit null unlinks (exclude_unset distinguishes "not sent" from null)
    linked_account_id: Optional[int] = None


class GoalOut(BaseModel):
    model_config = {"from_attributes": True}

    id: int
    name: str
    description: Optional[str]
    goal_type: str
    target_amount: float
    current_amount: float
    target_date: Optional[_dt.date]
    status: str
    progress_pct: float = 0.0
    linked_account_id: Optional[int] = None
    linked_account_name: Optional[str] = None
    auto_tracked: bool = False
    created_at: _dt.datetime
    updated_at: _dt.datetime

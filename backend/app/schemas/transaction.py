import datetime as _dt
from typing import Optional

from pydantic import BaseModel, Field


class TransactionOut(BaseModel):
    id: int
    account_id: int
    plaid_transaction_id: Optional[str] = None
    amount: float
    date: _dt.date
    name: str
    merchant_name: Optional[str] = None
    category: Optional[str] = None
    subcategory: Optional[str] = None
    plaid_category: Optional[str] = None
    pending: bool
    notes: Optional[str] = None
    tags: Optional[str] = None
    created_at: _dt.datetime

    model_config = {"from_attributes": True}


class TransactionUpdate(BaseModel):
    notes: Optional[str] = None
    tags: Optional[str] = None
    category: Optional[str] = None


class TransactionPage(BaseModel):
    items: list[TransactionOut]
    total: int
    page: int
    limit: int
    pages: int
    # Money totals across the ENTIRE filtered set, not just this page
    total_in: float = 0.0
    total_out: float = 0.0
    net: float = 0.0


class TransactionSummary(BaseModel):
    start_date: _dt.date
    end_date: _dt.date
    total_income: float = Field(description="Sum of negative amounts (money in)")
    total_spending: float = Field(description="Sum of positive amounts (money out)")
    net: float
    transaction_count: int

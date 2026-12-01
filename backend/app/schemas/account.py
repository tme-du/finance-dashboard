from datetime import datetime
from typing import Optional

from pydantic import BaseModel


class AccountOut(BaseModel):
    id: int
    name: str
    official_name: Optional[str] = None
    type: str
    subtype: Optional[str] = None
    current_balance: Optional[float] = None
    available_balance: Optional[float] = None
    currency: str
    institution_name: Optional[str] = None
    last_synced: Optional[datetime] = None
    created_at: datetime
    source: str = "plaid"
    last_updated: Optional[datetime] = None
    notes: Optional[str] = None
    interest_rate: Optional[float] = None
    min_payment: Optional[float] = None
    is_business: bool = False
    company_id: Optional[str] = None

    model_config = {"from_attributes": True}


class AccountSummary(BaseModel):
    total_assets: float
    total_liabilities: float
    net_worth: float
    account_count: int


class ManualAccountCreate(BaseModel):
    name: str
    type: str
    subtype: str = "other"
    balance: float
    institution_name: str = "Manual Entry"
    interest_rate: Optional[float] = None
    min_payment: Optional[float] = None
    notes: Optional[str] = None


class AccountFlagsUpdate(BaseModel):
    """Flags togglable on any account (Plaid or manual)."""

    is_business: Optional[bool] = None
    # Entity id from the company register; send null to clear.
    company_id: Optional[str] = None


class ManualAccountUpdate(BaseModel):
    balance: Optional[float] = None
    name: Optional[str] = None
    institution_name: Optional[str] = None
    interest_rate: Optional[float] = None
    min_payment: Optional[float] = None
    notes: Optional[str] = None

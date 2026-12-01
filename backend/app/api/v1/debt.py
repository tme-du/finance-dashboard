from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.models.account import Account
from app.services.debt_service import calculate_payoff_plan

router = APIRouter(prefix="/debt", tags=["debt"])

LIABILITY_TYPES = {"credit", "loan"}


# ── Schemas ──────────────────────────────────────────────────────────

class DebtItem(BaseModel):
    account_id: int
    name: str
    balance: float
    interest_rate: float | None
    min_payment: float | None
    category: str | None


class DebtSummaryResponse(BaseModel):
    debts: list[DebtItem]
    total_debt: float
    total_min_payments: float
    avg_interest_rate: float


class PayoffRequest(BaseModel):
    extra_monthly: float = 0
    strategy: str = "avalanche"


class PayoffDebtDetail(BaseModel):
    name: str
    account_id: int
    balance: float
    interest_rate: float
    min_payment: float
    payoff_month: int | None
    payoff_date: str | None
    total_interest: float


class MonthlyHistoryDebt(BaseModel):
    name: str
    remaining: float


class MonthlyHistoryPoint(BaseModel):
    month: int
    total_remaining: float
    debts: list[MonthlyHistoryDebt]


class PayoffPlanResponse(BaseModel):
    strategy: str
    payoff_months: int
    payoff_date: str
    total_interest_paid: float
    total_paid: float
    debts: list[PayoffDebtDetail]
    monthly_history: list[MonthlyHistoryPoint]


class CompareResponse(BaseModel):
    avalanche: PayoffPlanResponse
    snowball: PayoffPlanResponse
    avalanche_saves: float
    avalanche_faster_months: int


# ── Endpoints ────────────────────────────────────────────────────────

@router.get("/summary", response_model=DebtSummaryResponse)
def debt_summary(db: Session = Depends(get_db)):
    """Return all liability accounts with debt details."""
    accounts = (
        db.query(Account)
        .filter(Account.type.in_(LIABILITY_TYPES))
        .order_by(Account.current_balance.desc())
        .all()
    )

    debts = []
    for acct in accounts:
        balance = abs(float(acct.current_balance or 0))
        debts.append(DebtItem(
            account_id=acct.id,
            name=acct.name,
            balance=balance,
            interest_rate=float(acct.interest_rate) if acct.interest_rate is not None else None,
            min_payment=float(acct.min_payment) if acct.min_payment is not None else None,
            category=acct.subtype,
        ))

    rates = [d.interest_rate for d in debts if d.interest_rate is not None]
    total_debt = sum(d.balance for d in debts)
    total_min = sum(d.min_payment or 0 for d in debts)
    avg_rate = sum(rates) / len(rates) if rates else 0

    return DebtSummaryResponse(
        debts=debts,
        total_debt=round(total_debt, 2),
        total_min_payments=round(total_min, 2),
        avg_interest_rate=round(avg_rate, 2),
    )


def _get_eligible_debts(db: Session) -> list[dict]:
    """Get debts that have both interest_rate and min_payment set."""
    accounts = (
        db.query(Account)
        .filter(Account.type.in_(LIABILITY_TYPES))
        .all()
    )
    eligible = []
    for acct in accounts:
        if acct.interest_rate is not None and acct.min_payment is not None:
            eligible.append({
                "account_id": acct.id,
                "name": acct.name,
                "balance": abs(float(acct.current_balance or 0)),
                "interest_rate": float(acct.interest_rate),
                "min_payment": float(acct.min_payment),
            })
    return eligible


@router.post("/payoff-plan", response_model=PayoffPlanResponse)
def payoff_plan(body: PayoffRequest, db: Session = Depends(get_db)):
    """Calculate payoff plan for a given strategy and extra payment."""
    debts = _get_eligible_debts(db)
    result = calculate_payoff_plan(
        debts=debts,
        extra_monthly=body.extra_monthly,
        strategy=body.strategy,
    )
    return result


@router.post("/compare", response_model=CompareResponse)
def compare_strategies(body: PayoffRequest, db: Session = Depends(get_db)):
    """Run both strategies and return side-by-side comparison."""
    debts = _get_eligible_debts(db)

    avalanche = calculate_payoff_plan(debts=debts, extra_monthly=body.extra_monthly, strategy="avalanche")
    snowball = calculate_payoff_plan(debts=debts, extra_monthly=body.extra_monthly, strategy="snowball")

    return CompareResponse(
        avalanche=avalanche,
        snowball=snowball,
        avalanche_saves=round(snowball["total_interest_paid"] - avalanche["total_interest_paid"], 2),
        avalanche_faster_months=snowball["payoff_months"] - avalanche["payoff_months"],
    )

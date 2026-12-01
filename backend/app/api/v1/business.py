import datetime as _dt

from fastapi import APIRouter, Depends
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.models.account import Account
from app.models.transaction import Transaction
from app.services import homewick_service
from app.services.categorization_service import is_spending_clause

router = APIRouter(prefix="/business", tags=["business"])


@router.get("/summary")
def business_summary():
    """MRR, membership counts, and revenue history from the Homewick DB."""
    return homewick_service.get_business_summary()


@router.get("/contractors")
def business_contractors():
    """Per-cleaner YTD pay, unpaid balances, and 1099 flags from the Homewick DB."""
    return homewick_service.get_contractors()


@router.get("/pnl")
def business_pnl(db: Session = Depends(get_db)):
    """P&L from local transactions on business-flagged accounts."""
    from dateutil.relativedelta import relativedelta

    accounts = db.query(Account).filter(Account.is_business == True).all()  # noqa: E712
    account_ids = [a.id for a in accounts]

    today = _dt.date.today()
    month_start = today.replace(day=1)

    # Internal transfers are neither income nor expense (see transactions.py)
    non_transfer = is_spending_clause()

    def _totals(start: _dt.date, end: _dt.date) -> tuple[float, float]:
        """(income, expenses) in dollars — Plaid convention: negative = money in."""
        if not account_ids:
            return 0.0, 0.0
        base = db.query(Transaction).filter(
            Transaction.account_id.in_(account_ids),
            Transaction.date >= start,
            Transaction.date <= end,
            Transaction.pending == False,  # noqa: E712
            non_transfer,
        )
        income = abs(float(
            base.filter(Transaction.amount < 0)
            .with_entities(func.coalesce(func.sum(Transaction.amount), 0))
            .scalar()
        ))
        expenses = float(
            base.filter(Transaction.amount > 0)
            .with_entities(func.coalesce(func.sum(Transaction.amount), 0))
            .scalar()
        )
        return round(income, 2), round(expenses, 2)

    mtd_income, mtd_expenses = _totals(month_start, today)

    monthly = []
    for i in range(5, -1, -1):
        m_start = (today - relativedelta(months=i)).replace(day=1)
        m_end = (m_start + relativedelta(months=1)) - _dt.timedelta(days=1)
        income, expenses = _totals(m_start, m_end)
        monthly.append({
            "month": m_start.strftime("%Y-%m"),
            "income": income,
            "expenses": expenses,
        })

    recent = []
    if account_ids:
        recent_txns = (
            db.query(Transaction)
            .filter(Transaction.account_id.in_(account_ids))
            .order_by(Transaction.date.desc(), Transaction.id.desc())
            .limit(10)
            .all()
        )
        recent = [
            {
                "id": t.id,
                "date": t.date.isoformat(),
                "name": t.merchant_name or t.name,
                "amount": round(float(t.amount), 2),
                "category": t.category or "OTHER",
            }
            for t in recent_txns
        ]

    return {
        "has_business_accounts": bool(account_ids),
        "accounts": [
            {
                "id": a.id,
                "name": a.name,
                "balance": round(float(a.current_balance or 0), 2),
            }
            for a in accounts
        ],
        "mtd_income": mtd_income,
        "mtd_expenses": mtd_expenses,
        "mtd_net": round(mtd_income - mtd_expenses, 2),
        "monthly": monthly,
        "recent": recent,
    }

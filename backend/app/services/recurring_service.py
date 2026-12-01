import datetime as _dt
import re
from collections import defaultdict

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models.hidden_recurring import HiddenRecurring
from app.models.transaction import Transaction

SUBSCRIPTION_CATEGORIES = {"SUBSCRIPTIONS"}
BILL_CATEGORIES = {"HOUSING", "TRANSPORT", "FEES", "BILLS"}
# Moving money between own accounts, and one-off payments to people, are
# never recurring bills.
NON_RECURRING_CATEGORIES = {"TRANSFER", "PEOPLE"}


def normalize_name(name: str) -> str:
    """Normalize merchant name for grouping."""
    name = re.sub(r"[^\w\s]", "", name.lower())
    name = re.sub(r"\d+", "", name)
    return " ".join(name.split())


def detect_recurring_streams(
    db: Session,
    days: int = 90,
    personal_only: bool = False,
) -> list[tuple[dict, list[Transaction]]]:
    """Detect recurring transaction streams over the last `days` days.

    Returns (item, transactions) pairs where item is the summary dict
    detect_recurring() has always produced and transactions are the stream's
    underlying rows sorted oldest first — for callers that need charge history
    (e.g. the subscription auditor)."""
    cutoff = _dt.date.today() - _dt.timedelta(days=days)
    query = db.query(Transaction).filter(
        Transaction.date >= cutoff,
        Transaction.pending == False,  # noqa: E712
        func.coalesce(Transaction.category, "").notin_(NON_RECURRING_CATEGORIES),
    )
    if personal_only:
        from app.models.account import personal_transactions_only

        query = query.filter(personal_transactions_only())
    transactions = query.order_by(Transaction.date.asc()).all()

    hidden = {h.normalized_name for h in db.query(HiddenRecurring.normalized_name)}

    groups: dict[str, list] = defaultdict(list)
    for tx in transactions:
        key = normalize_name(tx.merchant_name or tx.name)
        if key.strip() and key not in hidden:
            groups[key].append(tx)

    recurring: list[tuple[dict, list[Transaction]]] = []
    for name, txs in groups.items():
        if len(txs) < 2:
            continue

        txs_sorted = sorted(txs, key=lambda x: x.date)
        gaps = []
        for i in range(1, len(txs_sorted)):
            gap = (txs_sorted[i].date - txs_sorted[i - 1].date).days
            gaps.append(gap)

        avg_gap = sum(gaps) / len(gaps)
        avg_amount = sum(abs(float(t.amount)) for t in txs) / len(txs)

        if 25 <= avg_gap <= 35:
            frequency = "MONTHLY"
            confidence = "HIGH" if all(25 <= g <= 35 for g in gaps) else "MEDIUM"
        elif 5 <= avg_gap <= 9:
            frequency = "WEEKLY"
            confidence = "HIGH" if all(5 <= g <= 9 for g in gaps) else "MEDIUM"
        elif 13 <= avg_gap <= 17:
            frequency = "BIWEEKLY"
            confidence = "MEDIUM"
        elif 350 <= avg_gap <= 380:
            frequency = "ANNUAL"
            confidence = "MEDIUM"
        else:
            continue

        last_tx = txs_sorted[-1]
        next_expected = last_tx.date + _dt.timedelta(days=round(avg_gap))
        # Plaid: positive = expense, negative = income
        is_income = float(last_tx.amount) < 0

        recurring.append((
            {
                "name": last_tx.merchant_name or last_tx.name,
                "normalized_name": name,
                "frequency": frequency,
                "confidence": confidence,
                "avg_amount": round(avg_amount, 2),
                "is_income": is_income,
                "last_date": last_tx.date.isoformat(),
                "next_expected": next_expected.isoformat(),
                "transaction_count": len(txs),
                "category": last_tx.category or "OTHER",
                "account_id": last_tx.account_id,
            },
            txs_sorted,
        ))

    return sorted(recurring, key=lambda pair: pair[0]["avg_amount"], reverse=True)


def detect_recurring(db: Session) -> list[dict]:
    """Detect recurring transactions from the last 90 days."""
    return [item for item, _txs in detect_recurring_streams(db)]


def _monthly_equivalent(item: dict) -> float:
    """Convert any frequency to monthly amount."""
    amt = item["avg_amount"]
    freq = item["frequency"]
    if freq == "WEEKLY":
        return amt * 4.33
    if freq == "BIWEEKLY":
        return amt * 2.17
    if freq == "ANNUAL":
        return amt / 12
    return amt  # MONTHLY


def build_recurring_summary(recurring: list[dict]) -> dict:
    """Build summary stats from recurring items."""
    expenses = [r for r in recurring if not r["is_income"]]
    income = [r for r in recurring if r["is_income"]]

    subscriptions = [r for r in expenses if r["category"] in SUBSCRIPTION_CATEGORIES]
    bills = [r for r in expenses if r["category"] in BILL_CATEGORIES]
    other_expenses = [r for r in expenses if r["category"] not in SUBSCRIPTION_CATEGORIES and r["category"] not in BILL_CATEGORIES]

    total_monthly_expenses = round(sum(_monthly_equivalent(r) for r in expenses), 2)
    total_monthly_income = round(sum(_monthly_equivalent(r) for r in income), 2)

    return {
        "total_monthly_recurring_expenses": total_monthly_expenses,
        "total_monthly_recurring_income": total_monthly_income,
        "monthly_net_recurring": round(total_monthly_income - total_monthly_expenses, 2),
        "subscription_count": len(subscriptions),
        "bill_count": len(bills) + len(other_expenses),
        "income_count": len(income),
    }

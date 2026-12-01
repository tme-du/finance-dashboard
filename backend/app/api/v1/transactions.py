import calendar as _cal
import datetime as _dt
import math
from datetime import datetime
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy import and_, case, extract, func, or_
from sqlalchemy.orm import Session
from thefuzz import fuzz

from app.core.database import get_db
from app.api.v1.subscriptions import clear_cache as clear_subscriptions_cache
from app.models.account import Account, personal_transactions_only
from app.models.hidden_recurring import HiddenRecurring
from app.models.merchant_category_memory import MerchantCategoryMemory
from app.models.transaction import Transaction
from app.schemas.transaction import (
    TransactionOut,
    TransactionPage,
    TransactionSummary,
    TransactionUpdate,
)
from app.models.own_transfer_keyword import OwnTransferKeyword
from app.services.categorization_service import (
    NON_SPENDING_CATEGORIES,
    categorize_transaction,
    is_spending_clause,
    own_transfer_keywords,
    recategorize_people_transfers,
)
from app.services.recurring_service import detect_recurring, build_recurring_summary

router = APIRouter(prefix="/transactions", tags=["transactions"])

DANGER_THRESHOLD = 1000.00


def _non_transfer():
    """Filter clause excluding transfers and people payments from income/spending math."""
    return is_spending_clause()


def _filtered_totals(query, category: Optional[str] = None):
    """IN/OUT money totals across the entire filtered set (all pages).

    Own-account transfers are money moving, not in/out — excluded unless the
    user is explicitly looking at the Transfer category."""
    if (category or "").upper() not in NON_SPENDING_CATEGORIES:
        query = query.filter(_non_transfer())
    row = query.with_entities(
        func.coalesce(
            func.sum(case((Transaction.amount < 0, -Transaction.amount), else_=0)), 0
        ),
        func.coalesce(
            func.sum(case((Transaction.amount > 0, Transaction.amount), else_=0)), 0
        ),
    ).one()
    return round(float(row[0]), 2), round(float(row[1]), 2)


@router.get("", response_model=TransactionPage)
def list_transactions(
    page: int = Query(1, ge=1),
    limit: int = Query(50, ge=1, le=200),
    account_id: Optional[int] = None,
    category: Optional[str] = None,
    start_date: Optional[_dt.date] = None,
    end_date: Optional[_dt.date] = None,
    search: Optional[str] = None,
    flow: Optional[str] = Query(None, pattern="^(income|expense)$"),
    db: Session = Depends(get_db),
):
    query = db.query(Transaction)

    if account_id is not None:
        query = query.filter(Transaction.account_id == account_id)
    if category is not None:
        query = query.filter(Transaction.category == category)
    if start_date is not None:
        query = query.filter(Transaction.date >= start_date)
    if end_date is not None:
        query = query.filter(Transaction.date <= end_date)
    # Plaid convention: negative = money in, positive = money out
    if flow == "income":
        query = query.filter(Transaction.amount < 0)
    elif flow == "expense":
        query = query.filter(Transaction.amount > 0)
    if search:
        search_stripped = search.strip()

        # Try amount search first (e.g. "163" or "$163.50")
        try:
            amount_val = float(search_stripped.replace("$", "").replace(",", ""))
            amount_matches = query.filter(
                func.abs(Transaction.amount).between(amount_val - 0.01, amount_val + 0.01)
            )
            amt_count = amount_matches.count()
            if amt_count > 0:
                total = amt_count
                pages = math.ceil(total / limit) if total > 0 else 1
                items = (
                    amount_matches.order_by(Transaction.date.desc(), Transaction.id.desc())
                    .offset((page - 1) * limit)
                    .limit(limit)
                    .all()
                )
                total_in, total_out = _filtered_totals(amount_matches, category)
                return TransactionPage(
                    items=items, total=total, page=page, limit=limit, pages=pages,
                    total_in=total_in, total_out=total_out,
                    net=round(total_in - total_out, 2),
                )
        except ValueError:
            pass

        # Exact contains match (fast path)
        pattern = f"%{search_stripped}%"
        exact_query = query.filter(
            or_(
                Transaction.name.ilike(pattern),
                Transaction.merchant_name.ilike(pattern),
                Transaction.category.ilike(pattern),
            )
        )
        exact_count = exact_query.count()

        if exact_count > 0:
            query = exact_query
        else:
            # Fuzzy fallback — score transactions from the last 12 months only
            search_lower = search_stripped.lower()
            fuzzy_cutoff = _dt.date.today() - _dt.timedelta(days=365)
            all_txns = query.filter(Transaction.date >= fuzzy_cutoff).all()
            fuzzy_matches = []
            for tx in all_txns:
                name_score = fuzz.partial_ratio(search_lower, (tx.name or "").lower())
                merchant_score = fuzz.partial_ratio(search_lower, (tx.merchant_name or "").lower())
                best = max(name_score, merchant_score)
                if best >= 65:
                    fuzzy_matches.append((tx, best))
            fuzzy_matches.sort(key=lambda x: x[1], reverse=True)
            items = [tx for tx, _ in fuzzy_matches]
            total = len(items)
            total_in = round(sum(-float(tx.amount) for tx in items if tx.amount < 0), 2)
            total_out = round(sum(float(tx.amount) for tx in items if tx.amount > 0), 2)
            pages = math.ceil(total / limit) if total > 0 else 1
            start_idx = (page - 1) * limit
            items = items[start_idx : start_idx + limit]
            return TransactionPage(
                items=items, total=total, page=page, limit=limit, pages=pages,
                total_in=total_in, total_out=total_out,
                net=round(total_in - total_out, 2),
            )

    total = query.count()
    total_in, total_out = _filtered_totals(query, category)
    pages = math.ceil(total / limit) if total > 0 else 1
    items = (
        query.order_by(Transaction.date.desc(), Transaction.id.desc())
        .offset((page - 1) * limit)
        .limit(limit)
        .all()
    )

    return TransactionPage(
        items=items, total=total, page=page, limit=limit, pages=pages,
        total_in=total_in, total_out=total_out,
        net=round(total_in - total_out, 2),
    )


@router.get("/summary", response_model=TransactionSummary)
def transaction_summary(
    start_date: _dt.date = Query(...),
    end_date: _dt.date = Query(...),
    account_id: Optional[int] = None,
    db: Session = Depends(get_db),
):
    query = db.query(Transaction).filter(
        Transaction.date >= start_date,
        Transaction.date <= end_date,
        Transaction.pending == False,  # noqa: E712
    )
    if account_id is not None:
        query = query.filter(Transaction.account_id == account_id)
    else:
        # Business accounts have their own P&L (/business/pnl) — keep the
        # personal summary personal
        query = query.filter(personal_transactions_only())

    # Plaid convention: positive = money out, negative = money in
    # Internal transfers are excluded from both totals
    total_spending = (
        query.filter(Transaction.amount > 0, _non_transfer())
        .with_entities(func.coalesce(func.sum(Transaction.amount), 0))
        .scalar()
    )
    total_income = (
        query.filter(Transaction.amount < 0, _non_transfer())
        .with_entities(func.coalesce(func.sum(Transaction.amount), 0))
        .scalar()
    )
    count = query.count()

    income_abs = abs(float(total_income))
    spending = float(total_spending)

    return TransactionSummary(
        start_date=start_date,
        end_date=end_date,
        total_income=income_abs,
        total_spending=spending,
        net=income_abs - spending,
        transaction_count=count,
    )


@router.get("/upcoming")
def get_upcoming(db: Session = Depends(get_db)):
    """Return upcoming payments for the next 30 days with cash flow projection."""
    recurring = detect_recurring(db)
    today = _dt.date.today()
    horizon = today + _dt.timedelta(days=30)

    # Build list of upcoming payments within 30 days
    upcoming = []
    for r in recurring:
        next_date = _dt.date.fromisoformat(r["next_expected"])
        # Generate occurrences within the 30-day window
        freq_days = {"WEEKLY": 7, "BIWEEKLY": 14, "MONTHLY": 30, "ANNUAL": 365}
        gap = freq_days.get(r["frequency"], 30)
        check_date = next_date
        # If next_expected is in the past, advance it
        while check_date < today:
            check_date += _dt.timedelta(days=gap)
        while check_date <= horizon:
            acct = db.get(Account, r["account_id"])
            acct_name = acct.name if acct else "Unknown"
            amount = -r["avg_amount"] if not r["is_income"] else r["avg_amount"]
            upcoming.append({
                "name": r["name"],
                "normalized_name": r["normalized_name"],
                "expected_date": check_date.isoformat(),
                "days_until": (check_date - today).days,
                "amount": round(amount, 2),
                "category": r["category"],
                "frequency": r["frequency"],
                "confidence": r["confidence"],
                "account_id": r["account_id"],
                "account_name": acct_name,
                "is_income": r["is_income"],
            })
            check_date += _dt.timedelta(days=gap)

    upcoming.sort(key=lambda x: x["expected_date"])

    # Cash flow projection: start with sum of all depository account balances
    asset_types = {"checking", "savings", "depository", "other"}
    accounts = db.query(Account).all()
    starting_balance = sum(
        float(a.current_balance or 0)
        for a in accounts
        if (a.type or "").lower() in asset_types
    )

    # Group upcoming by date
    by_date: dict[str, list] = {}
    for u in upcoming:
        by_date.setdefault(u["expected_date"], []).append(u)

    cash_flow = []
    running = round(starting_balance, 2)
    # Add today entry
    cash_flow.append({
        "date": today.isoformat(),
        "balance_start": running,
        "payments_due": [],
        "balance_end": running,
    })

    lowest_balance = running
    lowest_date = today.isoformat()

    for date_str in sorted(by_date.keys()):
        payments = by_date[date_str]
        balance_start = running
        for p in payments:
            running = round(running + p["amount"], 2)
        cash_flow.append({
            "date": date_str,
            "balance_start": round(balance_start, 2),
            "payments_due": [{"name": p["name"], "amount": p["amount"]} for p in payments],
            "balance_end": running,
        })
        if running < lowest_balance:
            lowest_balance = running
            lowest_date = date_str

    total_due = round(sum(u["amount"] for u in upcoming if not u["is_income"]), 2)

    return {
        "upcoming": upcoming,
        "cash_flow_projection": cash_flow,
        "total_due_next_30_days": total_due,
        "lowest_projected_balance": round(lowest_balance, 2),
        "lowest_balance_date": lowest_date,
        "danger_threshold": DANGER_THRESHOLD,
        "danger_detected": lowest_balance < DANGER_THRESHOLD,
        "starting_balance": round(starting_balance, 2),
    }


@router.get("/recurring")
def get_recurring(db: Session = Depends(get_db)):
    """Detect and return recurring transactions with summary."""
    recurring = detect_recurring(db)
    summary = build_recurring_summary(recurring)
    return {"recurring": recurring, "summary": summary}


@router.get("/recurring/summary")
def get_recurring_summary(db: Session = Depends(get_db)):
    """Lightweight recurring summary for dashboard widget."""
    recurring = detect_recurring(db)
    summary = build_recurring_summary(recurring)
    # Include top subscription names for the widget
    expenses = [r for r in recurring if not r["is_income"]]
    top_names = [r["name"] for r in expenses[:5]]
    return {**summary, "top_names": top_names}


class HideRecurringRequest(BaseModel):
    normalized_name: str
    name: str


@router.get("/recurring/hidden")
def list_hidden_recurring(db: Session = Depends(get_db)):
    """Merchants the user removed from recurring/upcoming detection."""
    rows = db.query(HiddenRecurring).order_by(HiddenRecurring.created_at.desc()).all()
    return [
        {"id": h.id, "normalized_name": h.normalized_name, "name": h.display_name}
        for h in rows
    ]


@router.post("/recurring/hidden", status_code=201)
def hide_recurring(body: HideRecurringRequest, db: Session = Depends(get_db)):
    """Stop treating a merchant as recurring (removes it from upcoming,
    recurring, subscriptions and the advisor's context). Transactions are kept."""
    key = body.normalized_name.strip()
    if not key:
        raise HTTPException(status_code=400, detail="normalized_name is required")
    existing = db.query(HiddenRecurring).filter_by(normalized_name=key).first()
    if not existing:
        existing = HiddenRecurring(normalized_name=key, display_name=body.name.strip() or key)
        db.add(existing)
        db.commit()
        db.refresh(existing)
    clear_subscriptions_cache()
    return {"id": existing.id, "normalized_name": existing.normalized_name, "name": existing.display_name}


@router.delete("/recurring/hidden/{hidden_id}", status_code=204)
def unhide_recurring(hidden_id: int, db: Session = Depends(get_db)):
    """Restore a hidden merchant to recurring detection."""
    row = db.get(HiddenRecurring, hidden_id)
    if not row:
        raise HTTPException(status_code=404, detail="Not found")
    db.delete(row)
    db.commit()
    clear_subscriptions_cache()


class OwnAccountRequest(BaseModel):
    keyword: str


def _own_account_out(k: OwnTransferKeyword) -> dict:
    return {"id": k.id, "keyword": k.keyword}


@router.get("/own-accounts")
def list_own_accounts(db: Session = Depends(get_db)):
    """Payee names that are the user's own accounts (Zelle/Cash App to them = transfer)."""
    rows = db.query(OwnTransferKeyword).order_by(OwnTransferKeyword.keyword).all()
    return [_own_account_out(k) for k in rows]


@router.post("/own-accounts", status_code=201)
def add_own_account(body: OwnAccountRequest, db: Session = Depends(get_db)):
    keyword = " ".join(body.keyword.lower().split())
    if len(keyword) < 2:
        raise HTTPException(status_code=400, detail="Name must be at least 2 characters")
    row = db.query(OwnTransferKeyword).filter_by(keyword=keyword).first()
    if not row:
        row = OwnTransferKeyword(keyword=keyword)
        db.add(row)
        db.commit()
        db.refresh(row)
    updated = recategorize_people_transfers(db)
    clear_subscriptions_cache()
    return {**_own_account_out(row), "updated": updated}


@router.delete("/own-accounts/{keyword_id}")
def remove_own_account(keyword_id: int, db: Session = Depends(get_db)):
    row = db.get(OwnTransferKeyword, keyword_id)
    if not row:
        raise HTTPException(status_code=404, detail="Not found")
    db.delete(row)
    db.commit()
    updated = recategorize_people_transfers(db)
    clear_subscriptions_cache()
    return {"updated": updated}


@router.get("/calendar")
def get_calendar(db: Session = Depends(get_db)):
    """Monthly P&L for every month that has transactions."""
    rows = (
        db.query(
            extract("year", Transaction.date).label("year"),
            extract("month", Transaction.date).label("month"),
            func.count(Transaction.id).label("tx_count"),
            func.coalesce(
                func.sum(
                    case(
                        (and_(Transaction.amount > 0, _non_transfer()), Transaction.amount),
                        else_=0,
                    )
                ),
                0,
            ).label("spending"),
            func.coalesce(
                func.sum(
                    case(
                        (and_(Transaction.amount < 0, _non_transfer()), Transaction.amount),
                        else_=0,
                    )
                ),
                0,
            ).label("income"),
        )
        .filter(Transaction.pending == False)  # noqa: E712
        .filter(personal_transactions_only())
        .group_by("year", "month")
        .order_by(extract("year", Transaction.date).desc(), extract("month", Transaction.date).desc())
        .all()
    )

    months = []
    for r in rows:
        year, month = int(r.year), int(r.month)
        income_abs = abs(float(r.income))
        spending = float(r.spending)
        months.append({
            "year": year,
            "month": month,
            "label": _dt.date(year, month, 1).strftime("%B %Y"),
            "total_income": round(income_abs, 2),
            "total_spending": round(spending, 2),
            "net": round(income_abs - spending, 2),
            "transaction_count": r.tx_count,
        })

    return {"months": months}


@router.get("/calendar/{year}/{month}")
def get_calendar_month(year: int, month: int, db: Session = Depends(get_db)):
    """Full month detail with category breakdown."""
    if month < 1 or month > 12:
        raise HTTPException(status_code=400, detail="Month must be 1-12")

    first_day = _dt.date(year, month, 1)
    last_day = _dt.date(year, month, _cal.monthrange(year, month)[1])

    base = db.query(Transaction).filter(
        Transaction.date >= first_day,
        Transaction.date <= last_day,
        Transaction.pending == False,  # noqa: E712
        personal_transactions_only(),
    )

    # Totals (internal transfers excluded)
    spending = float(
        base.filter(Transaction.amount > 0, _non_transfer())
        .with_entities(func.coalesce(func.sum(Transaction.amount), 0))
        .scalar()
    )
    income_abs = abs(float(
        base.filter(Transaction.amount < 0, _non_transfer())
        .with_entities(func.coalesce(func.sum(Transaction.amount), 0))
        .scalar()
    ))
    tx_count = base.count()

    # Category breakdown
    cat_rows = (
        base.with_entities(
            func.coalesce(Transaction.category, "OTHER").label("category"),
            func.sum(Transaction.amount).label("total"),
            func.count(Transaction.id).label("count"),
        )
        .group_by("category")
        .order_by(func.sum(Transaction.amount).desc())
        .all()
    )

    categories = []
    for cr in cat_rows:
        if cr.category in NON_SPENDING_CATEGORIES:
            continue  # transfers and people payments get their own section below
        amt = float(cr.total)
        categories.append({
            "category": cr.category,
            "amount": round(abs(amt), 2),
            "is_income": amt < 0,
            "transaction_count": cr.count,
        })

    # Top transactions (internal transfers excluded — listed separately)
    top_expenses = (
        base.filter(Transaction.amount > 0, _non_transfer())
        .order_by(Transaction.amount.desc())
        .limit(10)
        .all()
    )
    top_income = (
        base.filter(Transaction.amount < 0, _non_transfer())
        .order_by(Transaction.amount.asc())
        .limit(10)
        .all()
    )

    # Internal transfers — money moved between own accounts, neither
    # income nor spending
    transfer_q = base.filter(func.coalesce(Transaction.category, "").in_(NON_SPENDING_CATEGORIES))
    transfers_total = float(
        transfer_q.filter(Transaction.amount > 0)
        .with_entities(func.coalesce(func.sum(Transaction.amount), 0))
        .scalar()
    )
    transfers_count = transfer_q.count()
    top_transfers = (
        transfer_q.order_by(func.abs(Transaction.amount).desc()).limit(10).all()
    )

    def tx_to_dict(t: Transaction) -> dict:
        return {
            "id": t.id,
            "name": t.merchant_name or t.name,
            "amount": abs(float(t.amount)),
            "date": t.date.isoformat(),
            "category": t.category or "OTHER",
        }

    return {
        "year": year,
        "month": month,
        "label": first_day.strftime("%B %Y"),
        "total_income": round(income_abs, 2),
        "total_spending": round(spending, 2),
        "net": round(income_abs - spending, 2),
        "transaction_count": tx_count,
        "categories": categories,
        "top_expenses": [tx_to_dict(t) for t in top_expenses],
        "top_income": [tx_to_dict(t) for t in top_income],
        "transfers": {
            "total_moved": round(transfers_total, 2),
            "transaction_count": transfers_count,
            "top": [
                {**tx_to_dict(t), "direction": "out" if t.amount > 0 else "in"}
                for t in top_transfers
            ],
        },
    }


@router.get("/trends")
def get_spending_trends(
    months: int = Query(6, ge=2, le=24),
    db: Session = Depends(get_db),
):
    """Month-by-month spending breakdown by category for the last N months."""
    from dateutil.relativedelta import relativedelta

    today = _dt.date.today()
    result = []

    for i in range(months - 1, -1, -1):
        month_start = (today - relativedelta(months=i)).replace(day=1)
        month_end = (month_start + relativedelta(months=1)) - _dt.timedelta(days=1)

        txs = db.query(Transaction).filter(
            Transaction.date >= month_start,
            Transaction.date <= month_end,
            Transaction.pending == False,  # noqa: E712
            personal_transactions_only(),
        ).all()

        by_category: dict[str, float] = {}
        total_income = 0.0
        total_spending = 0.0

        for tx in txs:
            if (tx.category or "") in NON_SPENDING_CATEGORIES:
                # Internal transfers are neither income nor spending
                continue
            if tx.amount < 0:
                # Income (negative in Plaid)
                total_income += abs(float(tx.amount))
            else:
                cat = tx.category or "OTHER"
                by_category[cat] = by_category.get(cat, 0) + float(tx.amount)
                total_spending += float(tx.amount)

        entry: dict = {
            "month": month_start.strftime("%b %Y"),
            "month_short": month_start.strftime("%b"),
            "year": month_start.year,
            "month_num": month_start.month,
            "total_spending": round(total_spending, 2),
            "total_income": round(total_income, 2),
            "net": round(total_income - total_spending, 2),
            "by_category": {k: round(v, 2) for k, v in by_category.items()},
        }
        result.append(entry)

    # Month-over-month change
    for i in range(1, len(result)):
        prev = result[i - 1]["total_spending"]
        curr = result[i]["total_spending"]
        result[i]["mom_change_pct"] = round(((curr - prev) / prev) * 100, 1) if prev > 0 else 0

    all_categories = sorted({cat for m in result for cat in m["by_category"]})

    return {
        "months": result,
        "all_categories": all_categories,
        "period": f"Last {months} months",
    }


# NOTE: merchant-memory routes must be registered BEFORE the parameterized
# /{transaction_id} routes, or FastAPI matches "merchant-memory" as an id (422).
@router.get("/merchant-memory")
def list_merchant_memory(db: Session = Depends(get_db)):
    """Return all learned merchant→category mappings."""
    mappings = (
        db.query(MerchantCategoryMemory)
        .order_by(MerchantCategoryMemory.last_updated.desc())
        .all()
    )
    return {
        "mappings": [
            {
                "merchant": m.merchant_name,
                "category": m.category,
                "override_count": m.override_count,
                "last_updated": m.last_updated.isoformat() if m.last_updated else None,
            }
            for m in mappings
        ]
    }


@router.delete("/merchant-memory/{merchant}")
def delete_merchant_memory(merchant: str, db: Session = Depends(get_db)):
    """Remove a learned merchant→category mapping."""
    memory = (
        db.query(MerchantCategoryMemory)
        .filter(MerchantCategoryMemory.merchant_name == merchant.lower().strip())
        .first()
    )
    if not memory:
        raise HTTPException(status_code=404, detail="Merchant mapping not found")
    db.delete(memory)
    db.commit()
    return {"deleted": merchant}


@router.get("/{transaction_id}", response_model=TransactionOut)
def get_transaction(transaction_id: int, db: Session = Depends(get_db)):
    txn = db.get(Transaction, transaction_id)
    if not txn:
        raise HTTPException(status_code=404, detail="Transaction not found")
    return txn


@router.patch("/{transaction_id}", response_model=TransactionOut)
def update_transaction(
    transaction_id: int,
    body: TransactionUpdate,
    db: Session = Depends(get_db),
):
    txn = db.get(Transaction, transaction_id)
    if not txn:
        raise HTTPException(status_code=404, detail="Transaction not found")

    updates = body.model_dump(exclude_unset=True)
    new_category = updates.get("category")

    for field, value in updates.items():
        setattr(txn, field, value)

    # Mark as manually categorized when user changes category
    if new_category:
        txn.manually_categorized = True

    # Update merchant memory when category is manually changed
    if new_category and txn.merchant_name:
        merchant_key = txn.merchant_name.lower().strip()
        memory = (
            db.query(MerchantCategoryMemory)
            .filter(MerchantCategoryMemory.merchant_name == merchant_key)
            .first()
        )
        if memory:
            memory.category = new_category
            memory.override_count += 1
            memory.last_updated = datetime.utcnow()
        else:
            db.add(MerchantCategoryMemory(
                merchant_name=merchant_key,
                category=new_category,
            ))

        # Retroactively fix uncategorized transactions from same merchant
        db.query(Transaction).filter(
            Transaction.merchant_name == txn.merchant_name,
            Transaction.id != transaction_id,
            Transaction.category == "OTHER",
        ).update({"category": new_category})

    db.commit()
    db.refresh(txn)
    return txn


@router.post("/recategorize")
def recategorize_all(db: Session = Depends(get_db)):
    """Re-run auto-categorization on all transactions using full priority chain."""
    transactions = db.query(Transaction).all()
    own_keywords = own_transfer_keywords(db)
    updated = 0
    skipped = 0
    for tx in transactions:
        if tx.manually_categorized:
            skipped += 1
            continue
        new_cat = categorize_transaction(
            tx.name,
            plaid_category=tx.plaid_category,
            merchant_name=tx.merchant_name,
            db=db,
            own_keywords=own_keywords,
        )
        if new_cat != tx.category:
            tx.category = new_cat
            updated += 1
    db.commit()
    return {"updated": updated, "skipped_manual": skipped, "total": len(transactions)}

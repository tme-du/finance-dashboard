import calendar
import datetime as _dt
import json
import logging

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.database import get_db
from app.services.categorization_service import NON_SPENDING_CATEGORIES
from app.models.account import personal_transactions_only
from app.models.bill import Bill
from app.models.budget import Budget
from app.models.budget_plan import BudgetPlan
from app.models.transaction import Transaction
from app.schemas.budget import BudgetCreate, BudgetOut, BudgetSummaryOut, BudgetUpdate

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/budgets", tags=["budgets"])


def _month_range() -> tuple[_dt.date, _dt.date]:
    """Return (first_day, last_day) of the current month."""
    today = _dt.date.today()
    last_day = calendar.monthrange(today.year, today.month)[1]
    return _dt.date(today.year, today.month, 1), _dt.date(today.year, today.month, last_day)


def _spending_by_category(db: Session) -> dict[str, dict]:
    """Get current month spending and transaction count grouped by category."""
    start, end = _month_range()
    rows = (
        db.query(
            Transaction.category,
            func.coalesce(func.sum(Transaction.amount), 0),
            func.count(Transaction.id),
        )
        .filter(
            Transaction.date >= start,
            Transaction.date <= end,
            Transaction.amount > 0,
            Transaction.pending == False,  # noqa: E712
        )
        .group_by(Transaction.category)
        .all()
    )
    return {
        cat: {"spent": round(float(amt), 2), "count": int(cnt)}
        for cat, amt, cnt in rows
    }


def _compute_status(spent: float, limit: float, days_elapsed: int, days_in_month: int) -> tuple[str, float]:
    """Return (status, projected_spending)."""
    if days_elapsed == 0:
        days_elapsed = 1
    daily_rate = spent / days_elapsed
    projected = round(daily_rate * days_in_month, 2)

    if spent > limit:
        return "EXCEEDED", projected
    if spent / limit > 0.75 or projected > limit:
        return "WARNING", projected
    return "ON_TRACK", projected


def _enrich_budget(budget: Budget, spending: dict[str, dict]) -> BudgetOut:
    """Build a BudgetOut with computed fields."""
    today = _dt.date.today()
    _, last_day = _month_range()
    days_in_month = last_day.day
    days_elapsed = today.day
    days_remaining = days_in_month - days_elapsed

    cat_data = spending.get(budget.category, {"spent": 0.0, "count": 0})
    spent = cat_data["spent"]
    limit = float(budget.monthly_limit)
    remaining = round(limit - spent, 2)
    percent_used = round((spent / limit) * 100, 1) if limit > 0 else 0.0
    status, projected = _compute_status(spent, limit, days_elapsed, days_in_month)

    data = BudgetOut.model_validate(budget).model_dump()
    data.update(
        spent_this_month=spent,
        remaining=remaining,
        percent_used=percent_used,
        status=status,
        transaction_count=cat_data["count"],
        days_remaining_in_month=days_remaining,
        projected_spending=projected,
    )
    return BudgetOut(**data)


# ── Endpoints ──────────────────────────────────────────────────────


@router.get("", response_model=list[BudgetOut])
def list_budgets(db: Session = Depends(get_db)):
    budgets = db.query(Budget).order_by(Budget.category).all()
    spending = _spending_by_category(db)
    return [_enrich_budget(b, spending) for b in budgets]


@router.post("", response_model=BudgetOut, status_code=201)
def create_budget(body: BudgetCreate, db: Session = Depends(get_db)):
    existing = db.query(Budget).filter(Budget.category == body.category).first()
    if existing:
        raise HTTPException(status_code=409, detail=f"Budget for {body.category} already exists")

    budget = Budget(**body.model_dump())
    db.add(budget)
    db.commit()
    db.refresh(budget)
    spending = _spending_by_category(db)
    return _enrich_budget(budget, spending)


@router.patch("/{budget_id}", response_model=BudgetOut)
def update_budget(budget_id: int, body: BudgetUpdate, db: Session = Depends(get_db)):
    budget = db.get(Budget, budget_id)
    if not budget:
        raise HTTPException(status_code=404, detail="Budget not found")

    updates = body.model_dump(exclude_unset=True)
    for field, value in updates.items():
        setattr(budget, field, value)

    db.commit()
    db.refresh(budget)
    spending = _spending_by_category(db)
    return _enrich_budget(budget, spending)


@router.delete("/{budget_id}", status_code=204)
def delete_budget(budget_id: int, db: Session = Depends(get_db)):
    budget = db.get(Budget, budget_id)
    if not budget:
        raise HTTPException(status_code=404, detail="Budget not found")
    db.delete(budget)
    db.commit()


# ── Shame-Free Budget Coach ────────────────────────────────────────


class CoachRequest(BaseModel):
    monthly_income: float
    fixed_expenses: float
    spending_trigger: str


def _plan_to_dict(plan: BudgetPlan) -> dict:
    return {
        "id": plan.id,
        "monthly_income": plan.monthly_income,
        "fixed_expenses": plan.fixed_expenses,
        "spending_trigger": plan.spending_trigger,
        "content": json.loads(plan.plan_json) if plan.plan_json else {},
        "created_at": plan.created_at.isoformat() if plan.created_at else None,
    }


def _coach_defaults(db: Session) -> dict:
    """Suggested inputs computed from real data.

    suggested_income: average monthly income over the last 3 full calendar
    months (personal accounts, non-transfer, income = amount < 0).
    suggested_fixed_expenses: sum of tracked bills; falls back to the
    recurring-transactions monthly expense estimate when no bills exist."""
    from app.api.v1.transactions import _non_transfer

    today = _dt.date.today()
    first_of_current = today.replace(day=1)
    end = first_of_current - _dt.timedelta(days=1)  # last day of previous month
    start = first_of_current
    for _ in range(3):
        start = (start - _dt.timedelta(days=1)).replace(day=1)

    income_total = abs(float(
        db.query(func.coalesce(func.sum(Transaction.amount), 0))
        .filter(
            Transaction.date >= start,
            Transaction.date <= end,
            Transaction.pending == False,  # noqa: E712
            Transaction.amount < 0,
            _non_transfer(),
            personal_transactions_only(),
        )
        .scalar()
    ))
    suggested_income = round(income_total / 3, 2)

    bills_total = float(
        db.query(func.coalesce(func.sum(Bill.amount), 0)).scalar()
    )
    if bills_total > 0:
        suggested_fixed = round(bills_total, 2)
    else:
        from app.services.recurring_service import build_recurring_summary, detect_recurring

        summary = build_recurring_summary(detect_recurring(db))
        suggested_fixed = round(float(summary["total_monthly_recurring_expenses"]), 2)

    return {
        "suggested_income": suggested_income,
        "suggested_fixed_expenses": suggested_fixed,
    }


@router.get("/coach")
def get_coach_plan(db: Session = Depends(get_db)):
    """Latest budget coach plan (or null) plus suggested inputs from real data."""
    latest = db.query(BudgetPlan).order_by(BudgetPlan.id.desc()).first()
    return {
        "plan": _plan_to_dict(latest) if latest else None,
        "defaults": _coach_defaults(db),
    }


@router.post("/coach")
def create_coach_plan(body: CoachRequest, db: Session = Depends(get_db)):
    """Generate a new shame-free budget plan via Claude and persist it.

    Every generation is kept; the latest row is the active plan."""
    if not settings.ANTHROPIC_API_KEY:
        raise HTTPException(
            status_code=503,
            detail="AI features unavailable — ANTHROPIC_API_KEY not configured.",
        )
    if not body.spending_trigger.strip():
        raise HTTPException(status_code=400, detail="spending_trigger cannot be empty.")
    if body.monthly_income <= 0:
        raise HTTPException(status_code=400, detail="monthly_income must be positive.")
    if body.fixed_expenses < 0:
        raise HTTPException(status_code=400, detail="fixed_expenses cannot be negative.")

    from app.services.ai_service import generate_budget_coach_plan

    try:
        content = generate_budget_coach_plan(
            monthly_income=body.monthly_income,
            fixed_expenses=body.fixed_expenses,
            spending_trigger=body.spending_trigger.strip(),
            db=db,
        )
    except ValueError as e:
        # Unparseable AI output — do NOT persist garbage
        raise HTTPException(status_code=502, detail=str(e))
    except Exception:
        logger.exception("Failed to generate budget coach plan")
        raise HTTPException(status_code=500, detail="Failed to generate budget plan.")

    plan = BudgetPlan(
        monthly_income=body.monthly_income,
        fixed_expenses=body.fixed_expenses,
        spending_trigger=body.spending_trigger.strip(),
        plan_json=json.dumps(content),
    )
    db.add(plan)
    db.commit()
    db.refresh(plan)

    return {"plan": _plan_to_dict(plan)}


@router.get("/summary", response_model=BudgetSummaryOut)
def budget_summary(db: Session = Depends(get_db)):
    budgets = db.query(Budget).filter(Budget.is_active == True).order_by(Budget.category).all()  # noqa: E712
    spending = _spending_by_category(db)

    enriched = [_enrich_budget(b, spending) for b in budgets]

    budgeted_categories = {b.category for b in budgets}
    total_budgeted = sum(float(b.monthly_limit) for b in budgets)
    total_spent = sum(e.spent_this_month for e in enriched)
    total_remaining = round(total_budgeted - total_spent, 2)

    on_track = sum(1 for e in enriched if e.status == "ON_TRACK")
    warning = sum(1 for e in enriched if e.status == "WARNING")
    exceeded = sum(1 for e in enriched if e.status == "EXCEEDED")

    # Unbudgeted spending
    unbudgeted_cats = []
    unbudgeted_total = 0.0
    for cat, data in spending.items():
        # Transfers and people payments are money moving, not spending
        if cat and cat not in budgeted_categories and cat not in NON_SPENDING_CATEGORIES:
            unbudgeted_cats.append({"category": cat, "spent": data["spent"]})
            unbudgeted_total += data["spent"]

    today = _dt.date.today()
    month_label = today.strftime("%B %Y")

    return BudgetSummaryOut(
        month=month_label,
        total_budgeted=total_budgeted,
        total_spent=round(total_spent, 2),
        total_remaining=total_remaining,
        categories_on_track=on_track,
        categories_warning=warning,
        categories_exceeded=exceeded,
        unbudgeted_spending=round(unbudgeted_total, 2),
        unbudgeted_categories=sorted(unbudgeted_cats, key=lambda x: x["spent"], reverse=True),
        budgets=enriched,
    )

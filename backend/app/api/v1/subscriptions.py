"""Subscription auditor — recurring expense streams with price-change history.

Pure computation on top of recurring_service's stream detection: no new
tables. Results are cached in-process for 5 minutes."""

import datetime as _dt
import time

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.services.categorization_service import NON_SPENDING_CATEGORIES
from app.services.recurring_service import detect_recurring_streams

router = APIRouter(prefix="/subscriptions", tags=["subscriptions"])

# Detection window: a year back so price history and first_seen are meaningful
DETECTION_WINDOW_DAYS = 365
NEW_WITHIN_DAYS = 35
PRICE_CHANGE_THRESHOLD = 0.50
HISTORY_CAP = 24
CACHE_TTL_SECONDS = 300

_MONTHLY_FACTOR = {"WEEKLY": 4.33, "BIWEEKLY": 2.17, "MONTHLY": 1.0, "ANNUAL": 1 / 12}

_cache: dict = {"ts": 0.0, "data": None}


def _median(values: list[float]) -> float:
    ordered = sorted(values)
    n = len(ordered)
    mid = n // 2
    if n % 2 == 1:
        return ordered[mid]
    return (ordered[mid - 1] + ordered[mid]) / 2


def _build_subscriptions(db: Session) -> dict:
    today = _dt.date.today()
    new_cutoff = today - _dt.timedelta(days=NEW_WITHIN_DAYS)

    subscriptions = []
    for item, txs in detect_recurring_streams(
        db, days=DETECTION_WINDOW_DAYS, personal_only=True
    ):
        # Expense streams only; transfers and people payments are money movement, not spend
        if item["is_income"] or item["category"] in NON_SPENDING_CATEGORIES:
            continue

        # Charges = the stream's actual expense rows (positive = expense)
        charges = [t for t in txs if t.amount is not None and float(t.amount) > 0]
        if len(charges) < 2:
            continue

        amounts = [round(float(t.amount), 2) for t in charges]
        current_amount = amounts[-1]

        # Prior stable amount: median of all charges before the most recent
        prior_amounts = amounts[:-1]
        previous_amount = round(_median(prior_amounts), 2) if prior_amounts else None

        price_change = None
        if (
            previous_amount is not None
            and previous_amount > 0
            and abs(current_amount - previous_amount) > PRICE_CHANGE_THRESHOLD
        ):
            price_change = {
                "from": previous_amount,
                "to": current_amount,
                "pct": round((current_amount - previous_amount) / previous_amount * 100, 1),
            }

        first_seen = charges[0].date
        last_charged = charges[-1].date
        factor = _MONTHLY_FACTOR.get(item["frequency"], 1.0)
        monthly_cost = round(current_amount * factor, 2)

        raw_category = charges[-1].category
        subscriptions.append({
            "name": item["name"],
            "normalized_name": item["normalized_name"],
            "category": raw_category,
            "cadence": item["frequency"],
            "current_amount": current_amount,
            "previous_amount": previous_amount,
            "price_change": price_change,
            "is_new": first_seen >= new_cutoff,
            "first_seen": first_seen.isoformat(),
            "last_charged": last_charged.isoformat(),
            "times_charged": len(charges),
            "monthly_cost_estimate": monthly_cost,
            "annual_cost_estimate": round(monthly_cost * 12, 2),
            "history": [
                {"date": t.date.isoformat(), "amount": round(float(t.amount), 2)}
                for t in charges[-HISTORY_CAP:]  # oldest first, cap 24
            ],
        })

    subscriptions.sort(key=lambda s: s["monthly_cost_estimate"], reverse=True)

    return {
        "subscriptions": subscriptions,
        "totals": {
            "monthly": round(sum(s["monthly_cost_estimate"] for s in subscriptions), 2),
            "annual": round(sum(s["annual_cost_estimate"] for s in subscriptions), 2),
            "count": len(subscriptions),
            "price_increases": sum(
                1 for s in subscriptions
                if s["price_change"] and s["price_change"]["pct"] > 0
            ),
            "new_count": sum(1 for s in subscriptions if s["is_new"]),
        },
    }


def clear_cache() -> None:
    _cache["data"] = None


@router.get("")
def list_subscriptions(db: Session = Depends(get_db)):
    now = time.monotonic()
    if _cache["data"] is not None and now - _cache["ts"] < CACHE_TTL_SECONDS:
        return _cache["data"]

    data = _build_subscriptions(db)
    _cache["ts"] = now
    _cache["data"] = data
    return data

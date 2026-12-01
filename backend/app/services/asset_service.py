import datetime as _dt
from typing import Optional

from sqlalchemy.orm import Session

from app.models.account import Account
from app.models.asset import Asset, AssetValuation

ASSET_TYPES = ("real_estate", "land", "business", "other")
VALUATION_SOURCES = ("purchase", "appraisal", "estimate")

# Appraisals are occasional; nudge for a fresh one after a year.
STALE_AFTER_DAYS = 365


def value_on(asset: Asset, day: Optional[_dt.date] = None) -> Optional[float]:
    """Latest valuation on or before `day` (default today); purchase price if none."""
    day = day or _dt.date.today()
    if asset.purchase_date and asset.purchase_date > day:
        return None
    latest = None
    for v in asset.valuations:  # ordered by date
        if v.date <= day:
            latest = v
    if latest is not None:
        return float(latest.value)
    return float(asset.purchase_price) if asset.purchase_price is not None else None


def owned_assets(db: Session) -> list[Asset]:
    return db.query(Asset).filter(Asset.status == "owned").all()


def owned_value_on(db: Session, day: _dt.date, assets: Optional[list[Asset]] = None) -> float:
    """Total value of assets owned on `day`, for net worth history."""
    total = 0.0
    for a in assets if assets is not None else owned_assets(db):
        v = value_on(a, day)
        if v is not None:
            total += v
    return total


def ensure_purchase_valuation(db: Session, asset: Asset) -> None:
    """Owned assets start their value history at the purchase price."""
    if asset.status != "owned" or asset.purchase_price is None or asset.purchase_date is None:
        return
    existing = next((v for v in asset.valuations if v.source == "purchase"), None)
    if existing:
        existing.date = asset.purchase_date
        existing.value = asset.purchase_price
    else:
        asset.valuations.append(
            AssetValuation(date=asset.purchase_date, value=asset.purchase_price, source="purchase")
        )


def format_address(asset: Asset) -> Optional[str]:
    """One-line address: "12 Oak St, Apt 2, Magnolia, TX 77354"."""
    region = " ".join(p for p in (asset.state, asset.postal_code) if p)
    parts = [asset.address_line1, asset.address_line2, asset.city, region]
    line = ", ".join(p for p in parts if p)
    return line or None


def serialize(db: Session, asset: Asset) -> dict:
    today = _dt.date.today()
    current = value_on(asset) if asset.status == "owned" else None
    last = asset.valuations[-1] if asset.valuations else None

    loan = db.get(Account, asset.loan_account_id) if asset.loan_account_id else None
    loan_balance = abs(float(loan.current_balance or 0)) if loan else None

    goal = None
    if asset.goal_id is not None:
        from app.api.v1.goals import _goal_to_out
        from app.models.goal import Goal

        g = db.get(Goal, asset.goal_id)
        if g is not None:
            out = _goal_to_out(g, db)
            goal = {
                "id": out.id,
                "name": out.name,
                "target_amount": float(out.target_amount),
                "current_amount": float(out.current_amount),
                "progress_pct": float(out.progress_pct),
            }

    purchase = float(asset.purchase_price) if asset.purchase_price is not None else None
    return {
        "id": asset.id,
        "name": asset.name,
        "asset_type": asset.asset_type,
        "status": asset.status,
        "address_line1": asset.address_line1,
        "address_line2": asset.address_line2,
        "city": asset.city,
        "state": asset.state,
        "postal_code": asset.postal_code,
        "address": format_address(asset),
        "location": asset.location,
        "notes": asset.notes,
        "target_price": float(asset.target_price) if asset.target_price is not None else None,
        "target_date": asset.target_date.isoformat() if asset.target_date else None,
        "purchase_price": purchase,
        "purchase_date": asset.purchase_date.isoformat() if asset.purchase_date else None,
        "current_value": current,
        "gain": round(current - purchase, 2) if current is not None and purchase is not None else None,
        "equity": round(current - (loan_balance or 0), 2) if current is not None else None,
        "loan": {"account_id": loan.id, "name": loan.name, "balance": loan_balance} if loan else None,
        "goal": goal,
        "last_valued": last.date.isoformat() if last else None,
        "value_stale": bool(
            asset.status == "owned" and last and (today - last.date).days > STALE_AFTER_DAYS
        ),
        "valuations": [
            {"id": v.id, "date": v.date.isoformat(), "value": float(v.value), "source": v.source, "note": v.note}
            for v in asset.valuations
        ],
    }

import datetime as _dt
import json
import logging

import anthropic
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models.account import Account
from app.models.investment_holding import InvestmentHolding
from app.services import plaid_service

logger = logging.getLogger(__name__)

client = anthropic.Anthropic(api_key=settings.ANTHROPIC_API_KEY)
MODEL = "claude-sonnet-4-6"

# ── Type mapping: Plaid types → normalized asset classes ────────────────

ASSET_CLASS_MAP = {
    "equity": "US_EQUITY",
    "etf": "US_EQUITY",
    "mutual fund": "US_EQUITY",
    "fixed income": "FIXED_INCOME",
    "cash": "CASH",
    "cryptocurrency": "ALTERNATIVE",
    "derivative": "ALTERNATIVE",
    "other": "ALTERNATIVE",
}

# Known international tickers/keywords
INTERNATIONAL_KEYWORDS = {"vxus", "ixus", "vwo", "efa", "iefa", "vea", "acwx", "schy", "international", "emerging"}


def _classify_asset(ticker: str | None, name: str, plaid_type: str) -> str:
    """Classify a holding into an asset class."""
    lower_name = name.lower()
    lower_ticker = (ticker or "").lower()

    # Check international first
    if lower_ticker in INTERNATIONAL_KEYWORDS or "international" in lower_name or "emerging" in lower_name:
        return "INTERNATIONAL"

    # Bond / fixed income keywords
    if any(kw in lower_name for kw in ("bond", "treasury", "fixed income", "income fund")):
        return "FIXED_INCOME"
    if lower_ticker in {"bnd", "agg", "vbtlx", "tlt", "shy", "tip", "lqd", "hyg"}:
        return "FIXED_INCOME"

    return ASSET_CLASS_MAP.get(plaid_type.lower(), "US_EQUITY")


def sync_investments(access_token: str, account_id_map: dict[str, int], db: Session) -> int:
    """Sync investment holdings from Plaid for a given access token.
    account_id_map: {plaid_account_id: db_account_id}
    Returns number of holdings synced.
    """
    try:
        data = plaid_service.fetch_investment_holdings(access_token)
    except Exception as e:
        logger.warning("Failed to fetch investment holdings: %s", e)
        return 0

    holdings = data["holdings"]
    if not holdings:
        return 0

    # Clear existing holdings for these accounts
    db_account_ids = list(account_id_map.values())
    db.query(InvestmentHolding).filter(
        InvestmentHolding.account_id.in_(db_account_ids)
    ).delete(synchronize_session=False)

    count = 0
    for h in holdings:
        db_account_id = account_id_map.get(h["account_id"])
        if not db_account_id:
            continue

        db.add(InvestmentHolding(
            account_id=db_account_id,
            security_id=h["security_id"],
            ticker=h["ticker"],
            name=h["name"],
            type=h["type"],
            quantity=h["quantity"],
            price=h["price"],
            value=h["value"],
            cost_basis=h["cost_basis"],
            gain_loss=h["gain_loss"],
            gain_loss_pct=h["gain_loss_pct"],
            last_updated=_dt.datetime.utcnow(),
        ))
        count += 1

    db.commit()
    return count


def get_holdings(db: Session) -> dict:
    """All investment holdings, priced as of the last Plaid sync."""
    holdings = db.query(InvestmentHolding).all()

    if not holdings:
        return {
            "holdings": [],
            "total_portfolio_value": 0,
            "total_gain_loss": 0,
            "total_gain_loss_pct": 0,
            "live_pricing_count": 0,
            "as_of": _dt.datetime.utcnow().isoformat(),
        }

    # Get account names
    account_ids = list(set(h.account_id for h in holdings))
    accounts = db.query(Account).filter(Account.id.in_(account_ids)).all()
    account_names = {a.id: a.name for a in accounts}

    priced = []
    for h in holdings:
        gain = float(h.gain_loss) if h.gain_loss is not None else None
        gain_pct = float(h.gain_loss_pct) if h.gain_loss_pct is not None else None
        priced.append((h, float(h.price), float(h.value), gain, gain_pct, "last_sync"))

    total_value = sum(p[2] for p in priced)
    total_cost = sum(float(h.cost_basis or 0) for h in holdings if h.cost_basis)

    items = []
    for h, price, value, gain, gain_pct, source in sorted(priced, key=lambda p: p[2], reverse=True):
        items.append({
            "ticker": h.ticker,
            "name": h.name,
            "type": h.type,
            "value": round(value, 2),
            "quantity": round(float(h.quantity), 4),
            "price": round(price, 2),
            "cost_basis": round(float(h.cost_basis), 2) if h.cost_basis else None,
            "gain_loss": round(gain, 2) if gain is not None else None,
            "gain_loss_pct": round(gain_pct, 2) if gain_pct is not None else None,
            "account": account_names.get(h.account_id, "Unknown"),
            "weight": round((value / total_value) * 100, 1) if total_value > 0 else 0,
            "price_source": source,
        })

    total_gain_loss = sum(p[3] or 0 for p in priced)
    total_gain_loss_pct = round((total_gain_loss / total_cost) * 100, 2) if total_cost > 0 else 0
    live_count = sum(1 for p in priced if p[5] == "live")

    return {
        "holdings": items,
        "total_portfolio_value": round(total_value, 2),
        "total_gain_loss": round(total_gain_loss, 2),
        "total_gain_loss_pct": total_gain_loss_pct,
        "live_pricing_count": live_count,
        "as_of": _dt.datetime.utcnow().isoformat(),
    }


def get_allocation(db: Session, user_age: int = 28) -> dict:
    """Calculate actual vs target asset allocation based on user age."""
    holdings = db.query(InvestmentHolding).all()

    if not holdings:
        return {
            "allocation": {},
            "target_allocation": "AGE_BASED",
            "user_age": user_age,
            "rebalancing_needed": False,
            "drift_threshold_exceeded": [],
        }

    # Classify each holding
    class_totals: dict[str, float] = {
        "US_EQUITY": 0,
        "INTERNATIONAL": 0,
        "FIXED_INCOME": 0,
        "CASH": 0,
        "ALTERNATIVE": 0,
    }

    for h in holdings:
        asset_class = _classify_asset(h.ticker, h.name, h.type)
        class_totals[asset_class] += float(h.value)

    total = sum(class_totals.values())
    if total == 0:
        total = 1  # avoid division by zero

    # Age-based target allocation
    bonds_pct = min(user_age, 80)  # cap at 80%
    equity_pct = (100 - bonds_pct) * 0.70
    intl_pct = (100 - bonds_pct) * 0.20
    cash_pct = 5
    alt_pct = max(0, 100 - bonds_pct - equity_pct - intl_pct - cash_pct)

    # Adjust to ensure totals to ~100 (rounding)
    targets = {
        "US_EQUITY": round(equity_pct, 1),
        "INTERNATIONAL": round(intl_pct, 1),
        "FIXED_INCOME": round(bonds_pct, 1),
        "CASH": round(cash_pct, 1),
        "ALTERNATIVE": round(alt_pct, 1),
    }

    drift_threshold = 2.0  # percentage points
    drift_exceeded = []
    allocation = {}

    for cls in class_totals:
        actual_pct = round((class_totals[cls] / total) * 100, 1)
        target = targets.get(cls, 0)
        allocation[cls] = {
            "value": round(class_totals[cls], 2),
            "pct": actual_pct,
            "target": target,
        }
        if abs(actual_pct - target) > drift_threshold:
            drift_exceeded.append(cls)

    return {
        "allocation": allocation,
        "target_allocation": "AGE_BASED",
        "user_age": user_age,
        "rebalancing_needed": len(drift_exceeded) > 0,
        "drift_threshold_exceeded": drift_exceeded,
    }


def analyze_portfolio(db: Session, user_age: int = 28) -> dict:
    """Generate AI-powered portfolio analysis using Claude."""
    holdings_data = get_holdings(db)
    allocation_data = get_allocation(db, user_age)

    if not holdings_data["holdings"]:
        return {
            "analysis": "No investment holdings found. Connect an investment account to get AI-powered portfolio analysis.",
            "recommendations": [],
            "risk_flags": [],
        }

    # Build context for Claude
    holdings_summary = "\n".join(
        f"- {h['ticker'] or 'N/A'} ({h['name']}): ${h['value']:,.2f} ({h['weight']}% of portfolio)"
        + (f" — gain/loss: ${h['gain_loss']:+,.2f} ({h['gain_loss_pct']:+.1f}%)" if h['gain_loss'] is not None else "")
        for h in holdings_data["holdings"][:20]
    )

    alloc_summary = "\n".join(
        f"- {cls}: ${a['value']:,.2f} ({a['pct']}%) — target: {a['target']}%"
        for cls, a in allocation_data["allocation"].items()
    )

    drift_flags = allocation_data["drift_threshold_exceeded"]
    drift_str = ", ".join(drift_flags) if drift_flags else "None"

    prompt = (
        f"Analyze this investment portfolio for a {user_age}-year-old investor.\n\n"
        f"## Portfolio Overview\n"
        f"- Total Value: ${holdings_data['total_portfolio_value']:,.2f}\n"
        f"- Total Gain/Loss: ${holdings_data['total_gain_loss']:+,.2f} ({holdings_data['total_gain_loss_pct']:+.1f}%)\n\n"
        f"## Holdings\n{holdings_summary}\n\n"
        f"## Asset Allocation (Actual vs Age-Based Target)\n{alloc_summary}\n\n"
        f"## Drift Alerts (>2% off target): {drift_str}\n\n"
        f"Provide:\n"
        f"1. A 3-5 sentence portfolio analysis highlighting strengths and concerns\n"
        f"2. 2-4 specific actionable recommendations\n"
        f"3. Any risk flags (over-concentration, missing asset classes, etc.)\n\n"
        f"Return ONLY valid JSON — no markdown, no code fences:\n"
        f'{{\n'
        f'  "analysis": "...",\n'
        f'  "recommendations": ["...", "..."],\n'
        f'  "risk_flags": ["...", "..."]\n'
        f'}}'
    )

    try:
        response = client.messages.create(
            model=MODEL,
            max_tokens=1024,
            messages=[{"role": "user", "content": prompt}],
        )

        text = response.content[0].text.strip()
        if text.startswith("```"):
            text = text.split("\n", 1)[1] if "\n" in text else text[3:]
            if text.endswith("```"):
                text = text[:-3].strip()

        result = json.loads(text)
        result["tokens_used"] = response.usage.output_tokens
        return result

    except Exception as e:
        logger.warning("Failed to generate portfolio analysis: %s", e)
        return {
            "analysis": "Portfolio analysis is temporarily unavailable. Please try again.",
            "recommendations": [],
            "risk_flags": [],
        }

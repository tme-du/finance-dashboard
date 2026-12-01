import datetime as _dt
import logging

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models.account import Account, personal_transactions_only
from app.models.net_worth_snapshot import NetWorthSnapshot
from app.services.asset_service import owned_assets, owned_value_on, value_on
from app.services.categorization_service import is_spending_clause

logger = logging.getLogger(__name__)

ASSET_TYPES = {"checking", "savings", "investment", "depository", "other"}
LIABILITY_TYPES = {"credit", "loan"}

MILESTONE_TARGETS = [10_000, 25_000, 50_000, 100_000, 250_000, 500_000, 1_000_000, 2_000_000, 5_000_000]

MILESTONE_LABELS = {
    10_000: "First $10K",
    25_000: "First $25K",
    50_000: "First $50K",
    100_000: "First $100K",
    250_000: "$250K",
    500_000: "$500K",
    1_000_000: "$1M",
    2_000_000: "$2M",
    5_000_000: "$5M",
}


# Home page groups: how the stacked chart and grouped accounts card split money.
GROUP_ORDER = ["cash", "investments", "property", "credit", "loans"]


def account_group(acct: Account) -> str | None:
    if acct.type in LIABILITY_TYPES:
        return "credit" if acct.type == "credit" else "loans"
    if acct.type == "investment":
        return "investments"
    if acct.type in ASSET_TYPES:
        return "cash"
    return None


def _month_end(year: int, month: int) -> _dt.date:
    nxt = _dt.date(year + (month == 12), month % 12 + 1, 1)
    return nxt - _dt.timedelta(days=1)


def get_monthly_breakdown(db: Session, months: int = 12) -> dict:
    """Month-end balances per group, rebuilt backwards from today's balances.

    Cash and credit balances are walked back through synced transactions
    (Plaid: positive amount = money out of the account). Investments and
    manual accounts have no usable transaction trail, so they are held at
    today's value — those months are estimates.
    """
    from app.models.transaction import Transaction

    today = _dt.date.today()
    accounts = db.query(Account).all()
    assets_owned = owned_assets(db)
    first_txn = db.query(func.min(Transaction.date)).scalar()
    start = first_txn or today

    # Month list: from the first month with transaction data (or `months` back), to now.
    month_keys: list[tuple[int, int]] = []
    y, m = today.year, today.month
    while len(month_keys) < months and (y, m) >= (start.year, start.month):
        month_keys.append((y, m))
        y, m = (y - 1, 12) if m == 1 else (y, m - 1)
    month_keys.reverse()

    # Transactions after the oldest month end, per account, oldest first.
    oldest_end = _month_end(*month_keys[0]) if month_keys else today
    rows = (
        db.query(Transaction.account_id, Transaction.date, Transaction.amount)
        .filter(Transaction.date > oldest_end, Transaction.pending == False)  # noqa: E712
        .all()
    )
    by_account: dict[int, list[tuple[_dt.date, float]]] = {}
    for acct_id, d, amt in rows:
        by_account.setdefault(acct_id, []).append((d, float(amt or 0)))

    points = []
    for (y, m) in month_keys:
        is_current = (y, m) == (today.year, today.month)
        end = today if is_current else _month_end(y, m)
        totals = {g: 0.0 for g in GROUP_ORDER}
        for acct in accounts:
            group = account_group(acct)
            if group is None:
                continue
            balance = abs(float(acct.current_balance or 0)) if group in ("credit", "loans") else float(acct.current_balance or 0)
            if not is_current and group in ("cash", "credit") and acct.source != "manual":
                after = sum(a for d, a in by_account.get(acct.id, []) if d > end)
                # Undo later activity: cash got `after` less, debt got `after` more.
                balance = balance + after if group == "cash" else balance - after
            totals[group] += balance
        # Property history is real: each asset's latest valuation as of that month end.
        totals["property"] = owned_value_on(db, end, assets_owned)
        assets = totals["cash"] + totals["investments"] + totals["property"]
        liabilities = totals["credit"] + totals["loans"]
        points.append({
            "month": f"{y:04d}-{m:02d}",
            "date": end.isoformat(),
            "is_current": is_current,
            "estimated": not is_current,
            **{g: round(v, 2) for g, v in totals.items()},
            "assets": round(assets, 2),
            "liabilities": round(liabilities, 2),
            "net_worth": round(assets - liabilities, 2),
        })

    return {
        "history_start": start.isoformat(),
        "investments_tracked_from": None if not points else today.replace(day=1).isoformat(),
        "months": points,
    }


def calculate_current_networth(db: Session) -> dict:
    accounts = db.query(Account).all()

    total_assets = 0.0
    total_liabilities = 0.0
    # Real-world assets get their own list: breakdown["assets"] holds accounts only.
    breakdown = {"assets": [], "liabilities": [], "properties": []}

    for acct in accounts:
        balance = float(acct.current_balance or 0)
        entry = {
            "account_id": acct.id,
            "name": acct.name,
            "type": acct.type,
            "balance": balance,
            "source": getattr(acct, "source", "plaid") or "plaid",
            "last_updated": str(acct.last_updated) if getattr(acct, "last_updated", None) else None,
            "last_synced": acct.last_synced.isoformat() + "Z" if acct.last_synced else None,
            "group": account_group(acct),
        }
        if acct.type in ASSET_TYPES:
            total_assets += balance
            breakdown["assets"].append(entry)
        elif acct.type in LIABILITY_TYPES:
            total_liabilities += abs(balance)
            breakdown["liabilities"].append(entry)

    # Owned real-world assets (property, land, …); planned purchases never count.
    for asset in owned_assets(db):
        value = value_on(asset)
        if value is None:
            continue
        last = asset.valuations[-1] if asset.valuations else None
        total_assets += value
        breakdown["properties"].append({
            "asset_id": asset.id,
            "name": asset.name,
            "type": asset.asset_type,
            "balance": value,
            "source": "asset",
            "last_updated": last.date.isoformat() if last else None,
            "last_synced": None,
            "group": "property",
        })

    net_worth = total_assets - total_liabilities

    return {
        "total_assets": round(total_assets, 2),
        "total_liabilities": round(total_liabilities, 2),
        "net_worth": round(net_worth, 2),
        "breakdown": breakdown,
    }


def take_snapshot(db: Session) -> NetWorthSnapshot:
    today = _dt.date.today()
    data = calculate_current_networth(db)

    existing = db.query(NetWorthSnapshot).filter(NetWorthSnapshot.date == today).first()
    if existing:
        existing.total_assets = data["total_assets"]
        existing.total_liabilities = data["total_liabilities"]
        existing.net_worth = data["net_worth"]
        existing.snapshot_data = data["breakdown"]
        db.commit()
        db.refresh(existing)
        return existing

    snapshot = NetWorthSnapshot(
        date=today,
        total_assets=data["total_assets"],
        total_liabilities=data["total_liabilities"],
        net_worth=data["net_worth"],
        snapshot_data=data["breakdown"],
    )
    db.add(snapshot)
    db.commit()
    db.refresh(snapshot)
    return snapshot


def get_history(db: Session, period: str) -> list[NetWorthSnapshot]:
    cutoff_map = {
        "7d": _dt.timedelta(days=7),
        "30d": _dt.timedelta(days=30),
        "90d": _dt.timedelta(days=90),
        "1y": _dt.timedelta(days=365),
    }

    query = db.query(NetWorthSnapshot).order_by(NetWorthSnapshot.date.asc())

    if period != "all" and period in cutoff_map:
        cutoff = _dt.date.today() - cutoff_map[period]
        query = query.filter(NetWorthSnapshot.date >= cutoff)

    return query.all()


def get_milestones(db: Session) -> dict:
    """Calculate milestone progress based on current net worth and snapshot history."""
    nw_data = calculate_current_networth(db)
    current_nw = nw_data["net_worth"]

    # Get all snapshots ordered by date for reached-date lookups
    snapshots = (
        db.query(NetWorthSnapshot)
        .order_by(NetWorthSnapshot.date.asc())
        .all()
    )

    milestones = []
    next_milestone = None

    for target in MILESTONE_TARGETS:
        label = MILESTONE_LABELS[target]
        reached = current_nw >= target
        progress_pct = round(min((current_nw / target) * 100, 100), 1) if target > 0 else 0

        reached_date = None
        if reached:
            for snap in snapshots:
                if float(snap.net_worth) >= target:
                    reached_date = str(snap.date)
                    break

        milestone = {
            "label": label,
            "target": target,
            "reached": reached,
            "reached_date": reached_date,
            "progress_pct": progress_pct,
        }
        milestones.append(milestone)

        if not reached and next_milestone is None:
            next_milestone = {
                "label": label,
                "target": target,
                "remaining": round(target - current_nw, 2),
                "progress_pct": progress_pct,
            }

    return {
        "current_net_worth": round(current_nw, 2),
        "milestones": milestones,
        "next_milestone": next_milestone,
    }


def calculate_wealth_score(db: Session) -> dict:
    """Calculate a 0-100 Wealth Score from multiple financial health dimensions."""
    from app.models.goal import Goal
    from app.models.transaction import Transaction

    nw_data = calculate_current_networth(db)
    current_nw = nw_data["net_worth"]

    accounts = db.query(Account).all()

    # ── Component 1: Emergency Fund (20 pts) ──
    # Months of expenses covered by cash accounts — Plaid reports these as
    # type="depository" with subtype checking/savings
    cash_types = {"savings", "checking", "depository"}
    savings_balance = sum(
        float(a.current_balance or 0) for a in accounts
        if (a.type or "").lower() in cash_types
        or (a.subtype or "").lower() in {"savings", "checking"}
    )
    # Estimate monthly expenses from last 90 days of transactions
    # (internal transfers excluded)
    non_transfer = is_spending_clause()
    # Homewick business activity has its own P&L — keep personal stats personal
    personal_only = personal_transactions_only()
    ninety_days_ago = _dt.date.today() - _dt.timedelta(days=90)
    spending_90d = (
        db.query(func.coalesce(func.sum(Transaction.amount), 0))
        .filter(Transaction.date >= ninety_days_ago, Transaction.amount > 0, non_transfer, personal_only)
        .scalar()
    )
    monthly_expenses = float(spending_90d) / 3.0 if spending_90d else 1.0
    if monthly_expenses <= 0:
        monthly_expenses = 1.0
    months_covered = savings_balance / monthly_expenses
    ef_score = min(months_covered / 6.0, 1.0) * 100
    ef_weighted = round(ef_score / 100 * 20, 1)
    ef_detail = f"{months_covered:.1f} months covered — target is 6 months"

    # ── Component 2: Savings Rate (25 pts) ──
    # Income vs savings in last 30 days (internal transfers excluded)
    thirty_days_ago = _dt.date.today() - _dt.timedelta(days=30)
    income_30d = abs(float(
        db.query(func.coalesce(func.sum(Transaction.amount), 0))
        .filter(Transaction.date >= thirty_days_ago, Transaction.amount < 0, non_transfer, personal_only)
        .scalar() or 0
    ))
    spending_30d = float(
        db.query(func.coalesce(func.sum(Transaction.amount), 0))
        .filter(Transaction.date >= thirty_days_ago, Transaction.amount > 0, non_transfer, personal_only)
        .scalar() or 0
    )
    monthly_savings = income_30d - spending_30d
    savings_rate = (monthly_savings / income_30d) if income_30d > 0 else 0
    sr_score = min(max(savings_rate / 0.20, 0), 1.0) * 100
    sr_weighted = round(sr_score / 100 * 25, 1)
    sr_detail = f"Saving {savings_rate * 100:.0f}% of income — target is 20%"

    # ── Component 3: Debt-to-Income (20 pts) ──
    total_liabilities = nw_data["total_liabilities"]
    # Monthly debt payments approximated as total liabilities / 12
    monthly_debt = total_liabilities / 12.0 if total_liabilities > 0 else 0
    dti_ratio = (monthly_debt / income_30d) if income_30d > 0 else 0
    dti_score = max(1.0 - dti_ratio, 0) * 100
    dti_weighted = round(dti_score / 100 * 20, 1)
    dti_detail = f"DTI ratio {dti_ratio * 100:.0f}% — {'good, below' if dti_ratio < 0.36 else 'above'} 36% threshold"

    # ── Component 4: Net Worth Trend (20 pts) ──
    old_snapshot = (
        db.query(NetWorthSnapshot)
        .filter(NetWorthSnapshot.date <= thirty_days_ago)
        .order_by(NetWorthSnapshot.date.desc())
        .first()
    )
    if old_snapshot and float(old_snapshot.net_worth) != 0:
        nw_change_pct = ((current_nw - float(old_snapshot.net_worth)) / abs(float(old_snapshot.net_worth))) * 100
    else:
        nw_change_pct = 0

    if nw_change_pct > 0:
        nwt_score = 100
    elif nw_change_pct == 0:
        nwt_score = 50
    else:
        nwt_score = max(0, 50 + nw_change_pct)  # Decreases from 50 as it gets more negative

    nwt_weighted = round(nwt_score / 100 * 20, 1)
    nwt_detail = f"Net worth {'grew' if nw_change_pct >= 0 else 'declined'} {abs(nw_change_pct):.1f}% last 30 days"

    # ── Component 5: Goal Progress (15 pts) ──
    active_goals = db.query(Goal).filter(Goal.status == "active").all()
    total_goals = len(active_goals)
    goals_on_track = 0
    for g in active_goals:
        target = float(g.target_amount) if g.target_amount else 0
        current = float(g.current_amount) if g.current_amount else 0
        if target > 0 and (current / target) >= 0.5:
            goals_on_track += 1

    gp_score = (goals_on_track / total_goals * 100) if total_goals > 0 else 50
    gp_weighted = round(gp_score / 100 * 15, 1)
    gp_detail = f"{goals_on_track} of {total_goals} goals on track" if total_goals > 0 else "No active goals set"

    # ── Total Score ──
    total_score = round(ef_weighted + sr_weighted + dti_weighted + nwt_weighted + gp_weighted)

    # Grade
    if total_score >= 90:
        grade = "A+"
    elif total_score >= 85:
        grade = "A"
    elif total_score >= 80:
        grade = "A-"
    elif total_score >= 75:
        grade = "B+"
    elif total_score >= 70:
        grade = "B"
    elif total_score >= 65:
        grade = "B-"
    elif total_score >= 60:
        grade = "C+"
    elif total_score >= 55:
        grade = "C"
    elif total_score >= 50:
        grade = "C-"
    elif total_score >= 40:
        grade = "D"
    else:
        grade = "F"

    components = [
        {"name": "Emergency Fund", "score": round(ef_score), "max": 20, "weighted": ef_weighted, "detail": ef_detail},
        {"name": "Savings Rate", "score": round(sr_score), "max": 25, "weighted": sr_weighted, "detail": sr_detail},
        {"name": "Debt-to-Income", "score": round(dti_score), "max": 20, "weighted": dti_weighted, "detail": dti_detail},
        {"name": "Net Worth Trend", "score": round(nwt_score), "max": 20, "weighted": nwt_weighted, "detail": nwt_detail},
        {"name": "Goal Progress", "score": round(gp_score), "max": 15, "weighted": gp_weighted, "detail": gp_detail},
    ]

    return {
        "score": total_score,
        "grade": grade,
        "components": components,
    }


def get_wealth_score_with_ai(db: Session) -> dict:
    """Calculate wealth score and add AI summary."""
    result = calculate_wealth_score(db)

    # Build AI summary
    try:
        import anthropic
        from app.core.config import settings

        client = anthropic.Anthropic(api_key=settings.ANTHROPIC_API_KEY)

        components_text = "\n".join(
            f"- {c['name']}: {c['score']}/100 (weighted {c['weighted']}/{c['max']}pts) — {c['detail']}"
            for c in result["components"]
        )

        prompt = f"""You are a financial health advisor. Based on the following Wealth Score breakdown, provide a 1-2 sentence summary with the most actionable insight.

Score: {result['score']}/100 (Grade: {result['grade']})

Components:
{components_text}

Be direct and specific. Focus on the weakest area and what to do about it. Do not use markdown."""

        response = client.messages.create(
            model="claude-sonnet-4-6",
            max_tokens=150,
            messages=[{"role": "user", "content": prompt}],
        )
        result["ai_summary"] = response.content[0].text
    except Exception as e:
        logger.warning("Failed to generate AI wealth score summary: %s", e)
        # Fallback: generate a simple summary from components
        weakest = min(result["components"], key=lambda c: c["score"])
        result["ai_summary"] = f"Focus on improving your {weakest['name']} score ({weakest['score']}/100). {weakest['detail']}."

    return result

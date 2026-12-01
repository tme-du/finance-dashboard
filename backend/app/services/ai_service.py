import datetime as _dt
import json
import logging

import anthropic
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models.account import Account, personal_transactions_only
from app.models.budget import Budget
from app.models.goal import Goal
from app.models.transaction import Transaction
from app.services.categorization_service import NON_SPENDING_CATEGORIES, is_spending_clause
from app.services.networth_service import calculate_current_networth, ASSET_TYPES, LIABILITY_TYPES
from app.services.recurring_service import detect_recurring, build_recurring_summary, _monthly_equivalent

logger = logging.getLogger(__name__)

client = anthropic.Anthropic(api_key=settings.ANTHROPIC_API_KEY)

MODEL = "claude-sonnet-4-6"


def build_financial_context(db: Session) -> dict:
    """Pull all financial data needed for the AI prompt."""

    # Net worth
    nw = calculate_current_networth(db)

    # 30-day net worth change
    thirty_days_ago = _dt.date.today() - _dt.timedelta(days=30)
    from app.models.net_worth_snapshot import NetWorthSnapshot

    old_snapshot = (
        db.query(NetWorthSnapshot)
        .filter(NetWorthSnapshot.date <= thirty_days_ago)
        .order_by(NetWorthSnapshot.date.desc())
        .first()
    )
    nw_change = 0.0
    nw_change_pct = 0.0
    if old_snapshot and old_snapshot.net_worth:
        nw_change = nw["net_worth"] - float(old_snapshot.net_worth)
        if float(old_snapshot.net_worth) != 0:
            nw_change_pct = (nw_change / float(old_snapshot.net_worth)) * 100

    # Accounts
    accounts = db.query(Account).all()
    accounts_list = []
    for a in accounts:
        accounts_list.append({
            "name": a.name,
            "type": a.type,
            "balance": float(a.current_balance or 0),
        })

    # Transaction summary for last 30 days
    start = _dt.date.today() - _dt.timedelta(days=30)
    end = _dt.date.today()

    txn_query = db.query(Transaction).filter(
        Transaction.date >= start,
        Transaction.date <= end,
        Transaction.pending == False,  # noqa: E712
        # Homewick business activity has its own P&L — keep personal stats personal
        personal_transactions_only(),
    )

    # Exclude internal transfers from income/spending totals
    non_transfer = is_spending_clause()

    total_spending = float(
        txn_query.filter(Transaction.amount > 0, non_transfer)
        .with_entities(func.coalesce(func.sum(Transaction.amount), 0))
        .scalar()
    )
    total_income = abs(float(
        txn_query.filter(Transaction.amount < 0, non_transfer)
        .with_entities(func.coalesce(func.sum(Transaction.amount), 0))
        .scalar()
    ))

    # Top spending categories — TRANSFER excluded: internal transfers are the
    # user's own money moving between accounts, never spending.
    categories = (
        txn_query.filter(Transaction.amount > 0, Transaction.category.isnot(None), non_transfer)
        .with_entities(Transaction.category, func.sum(Transaction.amount))
        .group_by(Transaction.category)
        .order_by(func.sum(Transaction.amount).desc())
        .limit(8)
        .all()
    )
    categories_list = [
        {"category": cat, "amount": round(float(amt), 2)}
        for cat, amt in categories
    ]

    # Transfers and people payments this month (outgoing side only, to avoid double count)
    transfers_moved = float(
        txn_query.filter(Transaction.amount > 0, Transaction.category.in_(NON_SPENDING_CATEGORIES))
        .with_entities(func.coalesce(func.sum(Transaction.amount), 0))
        .scalar()
    )

    # Goals
    goals = db.query(Goal).all()
    goals_list = []
    for g in goals:
        progress = 0
        if g.target_amount and g.target_amount > 0:
            progress = round((float(g.current_amount or 0) / float(g.target_amount)) * 100, 1)
        goals_list.append({
            "name": g.name,
            "type": g.goal_type,
            "target": float(g.target_amount or 0),
            "current": float(g.current_amount or 0),
            "progress_pct": progress,
            "status": g.status,
            "target_date": str(g.target_date) if g.target_date else None,
        })

    # Liabilities
    liabilities = [a for a in accounts_list if a["type"] in LIABILITY_TYPES]

    # Real-world assets (property, land, …): owned count toward net worth, planned don't
    from app.models.asset import Asset
    from app.services.asset_service import serialize as serialize_asset

    assets_list = [
        serialize_asset(db, a) for a in db.query(Asset).filter(Asset.status.in_(("owned", "planned"))).all()
    ]

    # Budgets — query month-to-date spending per budgeted category directly
    # (the top-8 categories list above would report $0 for categories ranked 9th+)
    import calendar
    from app.api.v1.budgets import _spending_by_category

    active_budgets = db.query(Budget).filter(Budget.is_active == True).all()  # noqa: E712
    today = _dt.date.today()
    days_in_month = calendar.monthrange(today.year, today.month)[1]
    days_elapsed = today.day if today.day > 0 else 1
    budget_spending = _spending_by_category(db)

    budgets_list = []
    for b in active_budgets:
        cat_spent = budget_spending.get(b.category, {}).get("spent", 0.0)
        limit = float(b.monthly_limit)
        daily_rate = cat_spent / days_elapsed
        projected = round(daily_rate * days_in_month, 2)
        if cat_spent > limit:
            status = "EXCEEDED"
        elif limit > 0 and (cat_spent / limit > 0.75 or projected > limit):
            status = "WARNING"
        else:
            status = "ON_TRACK"
        budgets_list.append({
            "category": b.category,
            "limit": limit,
            "spent": cat_spent,
            "remaining": round(limit - cat_spent, 2),
            "status": status,
            "projected": projected,
        })

    # Recurring transactions — TRANSFER streams excluded from what feeds the
    # AI: recurring transfers are savings/money movement, not bills.
    recurring_items = [r for r in detect_recurring(db) if r["category"] not in NON_SPENDING_CATEGORIES]
    recurring_summary = build_recurring_summary(recurring_items)
    recurring_list = []
    for r in recurring_items:
        recurring_list.append({
            "name": r["name"],
            "frequency": r["frequency"],
            "monthly_cost": round(_monthly_equivalent(r), 2),
            "is_income": r["is_income"],
            "category": r["category"],
            "next_expected": r["next_expected"],
        })

    return {
        "net_worth": nw["net_worth"],
        "net_worth_change": round(nw_change, 2),
        "net_worth_change_pct": round(nw_change_pct, 1),
        "total_assets": nw["total_assets"],
        "total_liabilities": nw["total_liabilities"],
        "accounts": accounts_list,
        "income": round(total_income, 2),
        "expenses": round(total_spending, 2),
        "cash_flow": round(total_income - total_spending, 2),
        "month": _dt.date.today().strftime("%B %Y"),
        "categories": categories_list,
        "transfers_moved": round(transfers_moved, 2),
        "goals": goals_list,
        "liabilities": liabilities,
        "assets": assets_list,
        "budgets": budgets_list,
        "recurring": recurring_list,
        "recurring_summary": recurring_summary,
        "date": _dt.date.today().isoformat(),
    }


def _build_system_prompt(ctx: dict) -> str:
    accounts_str = "\n".join(
        f"- {a['name']} ({a['type']}): ${a['balance']:,.2f}"
        for a in ctx["accounts"]
    ) or "No accounts connected yet."

    categories_str = "\n".join(
        f"- {c['category']}: ${c['amount']:,.2f}"
        for c in ctx["categories"]
    ) or "No spending data available."

    goals_str = "\n".join(
        f"- {g['name']} ({g['type']}, {g['status']}): ${g['current']:,.0f} / ${g['target']:,.0f} ({g['progress_pct']}%)"
        + (f" — target date: {g['target_date']}" if g["target_date"] else "")
        for g in ctx["goals"]
    ) or "No goals set."

    liabilities_str = "\n".join(
        f"- {l['name']} ({l['type']}): ${abs(l['balance']):,.2f}"
        for l in ctx["liabilities"]
    ) or "No liabilities."

    def _asset_line(a: dict) -> str:
        kind = a["asset_type"].replace("_", " ")
        if a["status"] == "planned":
            line = f"- PLANNED {a['name']} ({kind}{', ' + a['address'] if a['address'] else ''})"
            if a["target_price"]:
                line += f": target price ${a['target_price']:,.0f}"
            if a["target_date"]:
                line += f", buying by {a['target_date']}"
            if a["goal"]:
                line += f" — saving via goal '{a['goal']['name']}' ({a['goal']['progress_pct']}%)"
            return line
        line = f"- OWNED {a['name']} ({kind}{', ' + a['address'] if a['address'] else ''}): value ${a['current_value'] or 0:,.0f}"
        line += f" (last valued {a['last_valued']})" if a["last_valued"] else ""
        if a["purchase_price"] is not None:
            line += f", bought {a['purchase_date']} for ${a['purchase_price']:,.0f}"
        if a["loan"]:
            line += f", loan {a['loan']['name']} ${a['loan']['balance']:,.0f}, equity ${a['equity']:,.0f}"
        return line

    assets_str = "\n".join(_asset_line(a) for a in ctx.get("assets", [])) or "No property, land or other assets tracked."

    budgets_str = "\n".join(
        f"- {b['category']}: ${b['spent']:,.2f} / ${b['limit']:,.2f} ({b['status']}) — projected ${b['projected']:,.2f}/mo, remaining ${b['remaining']:,.2f}"
        for b in ctx.get("budgets", [])
    ) or "No budgets set."

    recurring = ctx.get("recurring", [])
    rs = ctx.get("recurring_summary", {})
    recurring_expenses = [r for r in recurring if not r["is_income"]]
    recurring_income = [r for r in recurring if r["is_income"]]
    recurring_str = ""
    if recurring_expenses or recurring_income:
        lines = [f"- Total subscriptions/bills: ${rs.get('total_monthly_recurring_expenses', 0):,.2f}/mo"]
        lines.append(f"- Total recurring income: ${rs.get('total_monthly_recurring_income', 0):,.2f}/mo")
        for r in recurring_expenses[:8]:
            lines.append(f"- {r['name']} ({r['frequency']}): ${r['monthly_cost']:,.2f}/mo [{r['category']}] — next: {r['next_expected']}")
        for r in recurring_income[:4]:
            lines.append(f"- {r['name']} ({r['frequency']}): +${r['monthly_cost']:,.2f}/mo — next: {r['next_expected']}")
        recurring_str = "\n".join(lines)
    else:
        recurring_str = "No recurring transactions detected yet."

    return f"""You are a personal financial advisor for the Mabaje family's private finance dashboard.
You have access to their complete financial picture. Be direct, specific, and actionable.
Use their actual numbers. Never give generic advice.

## Their Financial Data as of {ctx['date']}

### Net Worth
- Current: ${ctx['net_worth']:,.2f}
- 30D Change: ${ctx['net_worth_change']:+,.2f} ({ctx['net_worth_change_pct']:+.1f}%)

### Accounts
{accounts_str}

### This Month: {ctx['month']}
- Income: ${ctx['income']:,.2f}
- Expenses: ${ctx['expenses']:,.2f}
- Net Cash Flow: ${ctx['cash_flow']:+,.2f}

### Top Spending Categories
(internal transfers excluded — they are not spending)
{categories_str}

Internal transfers (not spending): ${ctx.get('transfers_moved', 0):,.2f} moved between own accounts this month.

### Goals
{goals_str}

### Liabilities
{liabilities_str}

### Property, Land & Other Assets
(owned assets count toward net worth at their latest appraisal; planned ones are future purchases and do not)
{assets_str}

### Monthly Budgets
{budgets_str}

### Recurring Monthly Costs
{recurring_str}

## Instructions
- Answer questions using only their actual data above
- Be specific with dollar amounts and percentages
- Keep responses concise — 2-4 sentences unless they ask for detail
- For insights: identify the single most important action they should take
- Tone: direct, professional, like a trusted CFO
- Flag EXCEEDED budgets as ALERT insights and WARNING budgets as WARN insights
- Praise ON_TRACK budgets when cash flow is tight
- TRANSFER activity is the user's own money moving between their own accounts.
  It is NEVER spending and NEVER income — never frame transfers as an expense,
  a cost, "eating" money, or a savings opportunity. If transfers are worth
  mentioning at all, describe them neutrally as money moved between accounts.
- PEOPLE is money sent to other people (Zelle, Cash App, remittances). The user
  is usually a middle man passing family money along (e.g. mom sends money to
  forward to an aunt), so PEOPLE is NOT spending and NOT a bill — treat it like
  TRANSFER: money moving through, never an expense or a place to cut back.
- Never say "I don't have access to" — you have everything above"""


def _sanitize_insight_actions(insights: list) -> list:
    """Strip invalid or non-whitelisted actions from insights (keep the
    insight, drop the action) — a bad action from Claude must never 500."""
    from app.services import advisor_tools

    schema_by_tool = {t["name"]: t["input_schema"] for t in advisor_tools.TOOLS}
    for insight in insights:
        if not isinstance(insight, dict) or "action" not in insight:
            continue
        action = insight.get("action")
        valid = (
            isinstance(action, dict)
            and action.get("tool") in advisor_tools.INSIGHT_ACTION_TOOLS
            and isinstance(action.get("params"), dict)
            and isinstance(action.get("label"), str)
            and bool(action["label"].strip())
        )
        if valid:
            required = schema_by_tool[action["tool"]].get("required", [])
            valid = all(k in action["params"] for k in required)
        if not valid:
            if action is not None:
                logger.warning("Stripping invalid insight action: %r", action)
            insight.pop("action", None)
    return insights


def generate_insights(db: Session) -> list[dict]:
    """Call Claude to generate 6 financial insights from live data."""
    from app.services import advisor_tools

    ctx = build_financial_context(db)

    if not ctx["accounts"]:
        return [
            {
                "id": "insight_no_accounts",
                "tag": "INFO",
                "priority": "HIGH",
                "title": "No accounts connected",
                "subtitle": "Connect your bank accounts via Plaid to get personalized insights.",
                "detail": "No financial accounts are linked yet, so there is no data to analyze. "
                          "Connect your bank accounts via Plaid to unlock personalized insights.",
                "key_numbers": [],
                "opening_message": "You haven't connected any accounts yet. Would you like help getting started?",
            }
        ]

    system = _build_system_prompt(ctx)

    action_tool_schemas = json.dumps([
        {"tool": t["name"], "description": t["description"], "params_schema": t["input_schema"]}
        for t in advisor_tools.TOOLS
        if t["name"] in advisor_tools.INSIGHT_ACTION_TOOLS
    ])

    response = client.messages.create(
        model=MODEL,
        max_tokens=4096,
        system=system,
        messages=[
            {
                "role": "user",
                "content": (
                    "Generate exactly 6 financial insights based on my current data. "
                    "Return ONLY valid JSON — no markdown, no code fences, no extra text.\n\n"
                    "For each insight return:\n"
                    '- id: "insight_1" through "insight_6"\n'
                    "- tag: ALERT | WARN | GOOD | INFO\n"
                    "- priority: HIGH | MEDIUM | LOW\n"
                    "- title: short punchy title (max 8 words)\n"
                    "- subtitle: one sentence summary shown in the card\n"
                    "- detail: 3-5 sentence full explanation with specific numbers from the data\n"
                    '- key_numbers: array of 2-4 objects with { "label": string, "value": string (formatted with $ or %), "type": "positive" | "negative" | "neutral" }\n'
                    "- opening_message: a conversational opener (2-3 sentences, references specific numbers, ends with a question to invite dialogue)\n"
                    '- action (OPTIONAL): a one-click fix the user can apply, shaped '
                    '{ "tool": string, "params": object, "label": string }. '
                    'label is a short imperative, e.g. "SET UP FOOD BUDGET $500/MO". '
                    "Attach an action ONLY when a single concrete, non-destructive step "
                    "directly fixes the insight — most insights should have NO action. "
                    "The tool must be one of these, with params matching its schema "
                    "exactly (use real ids/categories from the data above; never invent "
                    "them):\n"
                    f"{action_tool_schemas}\n\n"
                    "Example format:\n"
                    '[{"id":"insight_1","tag":"ALERT","priority":"HIGH",'
                    '"title":"Negative Net Worth",'
                    '"subtitle":"Your net worth is -$93,000 driven by auto loan",'
                    '"detail":"Your current net worth is -$93,000, driven entirely by...",'
                    '"key_numbers":[{"label":"Net Worth","value":"-$93,000","type":"negative"}],'
                    '"opening_message":"Your net worth is currently -$93,000... What would you like to explore?",'
                    '"action":{"tool":"create_budget","params":{"category":"FOOD","monthly_limit":500},"label":"SET UP FOOD BUDGET $500/MO"}}]'
                ),
            }
        ],
    )

    text = response.content[0].text.strip()
    # Strip markdown code fences if present
    if text.startswith("```"):
        text = text.split("\n", 1)[1] if "\n" in text else text[3:]
        if text.endswith("```"):
            text = text[:-3].strip()

    try:
        insights = json.loads(text)
        if isinstance(insights, list):
            return _sanitize_insight_actions(insights[:6])
    except json.JSONDecodeError:
        logger.warning("Failed to parse insights JSON from Claude response")

    return [
        {
            "id": "insight_unavailable",
            "tag": "INFO",
            "priority": "MEDIUM",
            "title": "Insights temporarily unavailable",
            "subtitle": "Please try refreshing in a moment.",
            "detail": "The AI response could not be parsed into insights this time. "
                      "This is usually transient — refresh to try again.",
            "key_numbers": [],
            "opening_message": "Insights are temporarily unavailable. Want to try refreshing?",
        }
    ]


def chat(message: str, history: list[dict], db: Session) -> tuple[str, int]:
    """Send a chat message to Claude with full financial context. Returns (response_text, tokens_used)."""
    ctx = build_financial_context(db)
    system = _build_system_prompt(ctx)

    messages = []
    for msg in history:
        messages.append({"role": msg["role"], "content": msg["content"]})
    messages.append({"role": "user", "content": message})

    response = client.messages.create(
        model=MODEL,
        max_tokens=1024,
        system=system,
        messages=messages,
    )

    text = response.content[0].text
    tokens = response.usage.output_tokens

    return text, tokens


ACTION_POLICY = """

## Taking Actions
You have tools that can read and CHANGE this dashboard's data (budgets, goals,
bills, transaction categories, account flags, syncs, net worth snapshots).
Rules:
- Take an action only when the user asks for it or clearly approves it. For
  purely informational questions, just answer — do not call write tools.
- Use the read tools (search/list) first when you need an id, a category, or
  current values. Never invent amounts, ids, or categories — if the user did
  not give a number, ask instead of guessing.
- Destructive tools (delete_budget, delete_goal, delete_bill) require
  confirmation: call them WITHOUT confirmed=true first, tell the user exactly
  what would be deleted, and pass confirmed=true ONLY after the user says yes
  in this chat. If the user already explicitly confirmed in their latest
  message (e.g. "yes, delete it"), you may pass confirmed=true directly.
- After acting, summarize exactly what changed using the real numbers from the
  tool results.
- If a tool returns an error, tell the user plainly what failed and why.
- You CANNOT move money anywhere. No transfers, payments, trades, or
  withdrawals exist in this app — actions are local bookkeeping edits plus a
  read-only bank data sync. Say so plainly if asked to move money."""


def chat_with_tools(message: str, history: list[dict], db: Session) -> tuple[str, list[dict], int]:
    """Agentic chat: Claude answers with full financial context and may take
    actions via advisor tools. Returns (reply_text, actions, tokens_used).

    History stays text-only role/content pairs — tool blocks live only inside
    this loop and are never returned to the caller.
    """
    from app.services import advisor_tools

    ctx = build_financial_context(db)
    system = _build_system_prompt(ctx) + ACTION_POLICY

    messages = []
    for msg in history:
        messages.append({"role": msg["role"], "content": msg["content"]})
    messages.append({"role": "user", "content": message})

    MAX_ITERATIONS = 8
    MAX_TOOL_CALLS = 15

    actions: list[dict] = []
    tokens = 0
    tool_calls = 0
    reply = ""

    # One extra pass is allowed past the iteration cap: it is forced to
    # tool_choice=none so the model must close with text.
    for iteration in range(MAX_ITERATIONS + 1):
        capped = iteration >= MAX_ITERATIONS or tool_calls >= MAX_TOOL_CALLS
        kwargs: dict = dict(
            model=MODEL,
            max_tokens=2048,
            system=system,
            messages=messages,
            tools=advisor_tools.TOOLS,
        )
        if capped:
            # Final no-tools call to get a closing text reply
            kwargs["tool_choice"] = {"type": "none"}

        response = client.messages.create(**kwargs)
        tokens += response.usage.output_tokens

        text_parts = [b.text for b in response.content if b.type == "text"]

        if response.stop_reason != "tool_use":
            reply = "\n".join(text_parts).strip()
            break

        # Execute every tool_use block, then feed results back
        tool_results = []
        for block in response.content:
            if block.type != "tool_use":
                continue
            tool_calls += 1
            result, action = advisor_tools.execute_tool(db, block.name, block.input or {})
            actions.append(action)
            tool_results.append({
                "type": "tool_result",
                "tool_use_id": block.id,
                "content": json.dumps(result, default=str),
            })

        messages.append({"role": "assistant", "content": response.content})
        messages.append({"role": "user", "content": tool_results})

    if not reply:
        # Defensive: every path above should produce text, but never return empty
        done = [a["summary"] for a in actions if a["status"] == "done" and not a.get("read")]
        reply = (
            "Here's what I completed: " + "; ".join(done)
            if done else "I wasn't able to complete that — please try again."
        )

    return reply, actions, tokens


def scenario_analysis(scenario: str, time_horizons: list[int], db: Session) -> dict:
    """Analyze a financial scenario using Claude with real financial data."""
    ctx = build_financial_context(db)
    base_prompt = _build_system_prompt(ctx)

    schema = json.dumps({
        "scenario": "short restatement of the scenario",
        "assumptions": ["assumption 1", "assumption 2", "..."],
        "impacts": {
            "immediate": {
                "net_worth_change": 0,
                "monthly_cash_flow_change": 0,
                "description": "..."
            },
            "year_1": {
                "projected_net_worth": 0,
                "net_worth_change_from_today": 0,
                "equity_built": 0,
                "description": "..."
            },
            "year_5": {
                "projected_net_worth": 0,
                "net_worth_change_from_today": 0,
                "equity_built": 0,
                "description": "..."
            },
            "year_10": {
                "projected_net_worth": 0,
                "net_worth_change_from_today": 0,
                "equity_built": 0,
                "description": "..."
            }
        },
        "verdict": "STRONG YES | YES | PROCEED WITH CAUTION | RISKY | NOT RECOMMENDED",
        "verdict_color": "GREEN | LIGHT_GREEN | WARN | RED | DARK_RED",
        "ai_analysis": "3-4 sentence analysis using their real numbers",
        "key_question": "The single most important question they should answer"
    }, indent=2)

    # Build time horizon keys
    horizon_keys = []
    for y in time_horizons:
        if y == 1:
            horizon_keys.append("year_1")
        elif y == 5:
            horizon_keys.append("year_5")
        elif y == 10:
            horizon_keys.append("year_10")

    system = (
        f"{base_prompt}\n\n"
        f"## Scenario Analysis Mode\n"
        f"You are now analyzing a financial 'what if' scenario.\n"
        f"Use the user's REAL financial data above to make projections.\n"
        f"Be specific with dollar amounts. Use current market rates for mortgages, interest rates, etc.\n"
        f"Today's date: {ctx['date']}\n"
    )

    user_msg = (
        f'The user wants to analyze this financial scenario: "{scenario}"\n\n'
        f"Their current financial situation:\n"
        f"- Net worth: ${ctx['net_worth']:,.2f}\n"
        f"- Monthly income: ${ctx['income']:,.2f}\n"
        f"- Monthly expenses: ${ctx['expenses']:,.2f}\n"
        f"- Monthly cash flow: ${ctx['cash_flow']:+,.2f}\n"
        f"- Total assets: ${ctx['total_assets']:,.2f}\n"
        f"- Total liabilities: ${ctx['total_liabilities']:,.2f}\n"
        f"- Goals: {json.dumps(ctx['goals'])}\n\n"
        f"Analyze the scenario:\n"
        f"1. List 4-6 key assumptions you're making\n"
        f"2. Calculate immediate impact on net worth and cash flow\n"
        f"3. Project net worth impact at {', '.join(str(y) for y in time_horizons)} years\n"
        f"4. Give a verdict: STRONG YES / YES / PROCEED WITH CAUTION / RISKY / NOT RECOMMENDED\n"
        f"5. Set verdict_color: GREEN for STRONG YES, LIGHT_GREEN for YES, WARN for PROCEED WITH CAUTION, RED for RISKY, DARK_RED for NOT RECOMMENDED\n"
        f"6. Write a 3-4 sentence analysis using their real numbers\n"
        f"7. End with the single most important question they should answer before deciding\n\n"
        f"Return ONLY valid JSON matching this exact schema:\n{schema}\n\n"
        f"The impacts object must include 'immediate' plus these keys: {', '.join(horizon_keys)}.\n"
        f"Use current market rates. Be specific with dollar amounts."
    )

    response = client.messages.create(
        model=MODEL,
        max_tokens=2048,
        system=system,
        messages=[{"role": "user", "content": user_msg}],
    )

    text = response.content[0].text.strip()
    # Strip markdown code fences if present
    if text.startswith("```"):
        text = text.split("\n", 1)[1] if "\n" in text else text[3:]
        if text.endswith("```"):
            text = text[:-3].strip()

    try:
        result = json.loads(text)
        result["tokens_used"] = response.usage.output_tokens
        return result
    except json.JSONDecodeError:
        logger.warning("Failed to parse scenario JSON from Claude response")
        raise ValueError("Failed to parse scenario analysis from AI response")


def tax_insights(db: Session) -> dict:
    """Call Claude to generate tax optimization insights from live financial data."""
    ctx = build_financial_context(db)

    current_year = _dt.date.today().year

    # Estimate annual income from 30-day data
    annual_income = round(ctx["income"] * 12, 2)

    # Account types present
    account_types = list(set(a["type"] for a in ctx["accounts"]))

    # Goals summary
    goals_summary = [{"name": g["name"], "type": g["type"], "status": g["status"]} for g in ctx["goals"]]

    system = _build_system_prompt(ctx)

    user_msg = (
        f"Analyze tax optimization opportunities for this user.\n\n"
        f"Their financial data:\n"
        f"- Estimated annual income: ${annual_income:,.2f} (based on last 30 days × 12)\n"
        f"- Monthly expenses by category: {json.dumps(ctx['categories'])}\n"
        f"- Detected account types: {json.dumps(account_types)}\n"
        f"- Goals: {json.dumps(goals_summary)}\n"
        f"- Year: {current_year}\n\n"
        f"Generate 4-6 tax optimization insights. For each:\n"
        f"- category: RETIREMENT | HSA | DEDUCTIONS | CREDITS | TIMING\n"
        f"- title: short actionable title\n"
        f"- detail: 2-3 sentences explaining the opportunity and why it matters\n"
        f"- estimated_savings: dollar estimate if quantifiable, null if not\n"
        f"- priority: HIGH | MEDIUM | LOW\n"
        f"- action: one specific next step\n\n"
        f"Also estimate their annual tax liability using standard deduction.\n"
        f"Always include a disclaimer that this is not professional tax advice.\n\n"
        f"Return ONLY valid JSON matching this exact schema — no markdown, no code fences:\n"
        f'{{\n'
        f'  "insights": [\n'
        f'    {{\n'
        f'      "category": "RETIREMENT",\n'
        f'      "title": "...",\n'
        f'      "detail": "...",\n'
        f'      "estimated_savings": 2350,\n'
        f'      "priority": "HIGH",\n'
        f'      "action": "..."\n'
        f'    }}\n'
        f'  ],\n'
        f'  "estimated_tax_summary": {{\n'
        f'    "estimated_annual_income": {annual_income},\n'
        f'    "estimated_federal_tax": 0,\n'
        f'    "estimated_effective_rate": 0.0,\n'
        f'    "disclaimer": "Estimates only — consult a tax professional for actual tax advice"\n'
        f'  }}\n'
        f'}}'
    )

    response = client.messages.create(
        model=MODEL,
        max_tokens=4096,
        system=system,
        messages=[{"role": "user", "content": user_msg}],
    )

    text = response.content[0].text.strip()
    # Strip markdown code fences if present
    if text.startswith("```"):
        text = text.split("\n", 1)[1] if "\n" in text else text[3:]
        if text.endswith("```"):
            text = text[:-3].strip()

    try:
        result = json.loads(text)
        result["tax_year"] = current_year
        result["generated_at"] = _dt.datetime.now(_dt.timezone.utc).isoformat()
        result["tokens_used"] = response.usage.output_tokens
        return result
    except json.JSONDecodeError:
        logger.warning("Failed to parse tax insights JSON from Claude response")
        # Return a minimal valid response
        return {
            "tax_year": current_year,
            "generated_at": _dt.datetime.now(_dt.timezone.utc).isoformat(),
            "insights": [],
            "estimated_tax_summary": {
                "estimated_annual_income": annual_income,
                "estimated_federal_tax": 0,
                "estimated_effective_rate": 0.0,
                "disclaimer": "Estimates only — consult a tax professional for actual tax advice",
            },
            "tokens_used": response.usage.output_tokens,
        }


def generate_weekly_digest(db: Session) -> dict:
    """Generate a Claude-written weekly financial digest covering the past 7 days."""
    ctx = build_financial_context(db)

    if not ctx["accounts"]:
        return {
            "headline": "Connect accounts to receive your weekly digest",
            "net_worth": {"change": 0, "change_pct": 0, "current": 0, "narrative": "No accounts connected yet."},
            "spending": {"total": 0, "vs_weekly_avg": 0, "on_budget": 0, "over_budget": 0,
                         "over_budget_category": None, "over_budget_amount": 0,
                         "narrative": "Connect your accounts to track spending."},
            "biggest_transaction": {"name": "N/A", "amount": 0, "date": None, "narrative": "No transactions yet."},
            "goals": {"summary": "No goals set.", "highlight_goal": None, "progress_change": 0},
            "action_item": {"title": "Connect your bank accounts", "detail": "Link your accounts via Plaid to get personalized weekly digests.", "priority": "HIGH"},
        }

    # Gather weekly-specific data
    today = _dt.date.today()
    week_start = today - _dt.timedelta(days=7)

    # Weekly transactions (personal accounts only)
    weekly_txns = (
        db.query(Transaction)
        .filter(
            Transaction.date >= week_start,
            Transaction.date <= today,
            Transaction.pending == False,  # noqa: E712
            personal_transactions_only(),
        )
        .all()
    )

    # Internal transfers are the user's own money moving — never spending/income
    def _is_transfer(t) -> bool:
        return (t.category or "") in NON_SPENDING_CATEGORIES

    non_transfer_txns = [t for t in weekly_txns if not _is_transfer(t)]

    weekly_spending = sum(float(t.amount) for t in non_transfer_txns if t.amount and float(t.amount) > 0)
    weekly_income = abs(sum(float(t.amount) for t in non_transfer_txns if t.amount and float(t.amount) < 0))
    weekly_transfers = sum(float(t.amount) for t in weekly_txns if _is_transfer(t) and t.amount and float(t.amount) > 0)

    # Biggest transaction (transfers excluded)
    biggest = max(non_transfer_txns, key=lambda t: abs(float(t.amount or 0)), default=None)
    biggest_info = {
        "name": biggest.name if biggest else "N/A",
        "amount": abs(float(biggest.amount)) if biggest else 0,
        "date": str(biggest.date) if biggest else None,
    } if biggest else {"name": "N/A", "amount": 0, "date": None}

    # Weekly spending by category (transfers excluded)
    cat_spending = {}
    for t in non_transfer_txns:
        if t.amount and float(t.amount) > 0 and t.category:
            cat_spending[t.category] = cat_spending.get(t.category, 0) + float(t.amount)

    # Budget comparison
    budgets = ctx.get("budgets", [])
    weekly_budgets = []
    for b in budgets:
        weekly_limit = float(b["limit"]) / 4.33  # monthly to weekly
        cat_spent = cat_spending.get(b["category"], 0)
        weekly_budgets.append({
            "category": b["category"],
            "weekly_limit": round(weekly_limit, 2),
            "spent": round(cat_spent, 2),
            "over": cat_spent > weekly_limit,
        })

    # Net worth change (7-day)
    from app.models.net_worth_snapshot import NetWorthSnapshot
    week_ago_snapshot = (
        db.query(NetWorthSnapshot)
        .filter(NetWorthSnapshot.date <= week_start)
        .order_by(NetWorthSnapshot.date.desc())
        .first()
    )
    nw_change = 0.0
    nw_change_pct = 0.0
    if week_ago_snapshot and week_ago_snapshot.net_worth:
        nw_change = ctx["net_worth"] - float(week_ago_snapshot.net_worth)
        if float(week_ago_snapshot.net_worth) != 0:
            nw_change_pct = (nw_change / float(week_ago_snapshot.net_worth)) * 100

    system = _build_system_prompt(ctx)

    digest_schema = json.dumps({
        "headline": "One-sentence summary of the week (max 15 words)",
        "net_worth": {
            "change": 0, "change_pct": 0.0, "current": 0,
            "narrative": "1-2 sentences explaining the net worth movement"
        },
        "spending": {
            "total": 0, "vs_weekly_avg": 0, "on_budget": 0, "over_budget": 0,
            "over_budget_category": "CATEGORY or null",
            "over_budget_amount": 0,
            "narrative": "1-2 sentences on spending patterns"
        },
        "biggest_transaction": {
            "name": "...", "amount": 0, "date": "YYYY-MM-DD",
            "narrative": "1 sentence about the biggest transaction"
        },
        "goals": {
            "summary": "1-2 sentences on goal progress",
            "highlight_goal": "name of most notable goal",
            "progress_change": 0
        },
        "action_item": {
            "title": "Short actionable title (max 8 words)",
            "detail": "2-3 sentences with specific dollar amounts and reasoning",
            "priority": "HIGH | MEDIUM | LOW"
        }
    }, indent=2)

    user_msg = (
        f"Generate my weekly financial digest for the week of "
        f"{week_start.strftime('%b %d')} - {today.strftime('%b %d, %Y')}.\n\n"
        f"WEEKLY DATA:\n"
        f"- Net worth change this week: ${nw_change:+,.2f} ({nw_change_pct:+.1f}%)\n"
        f"- Current net worth: ${ctx['net_worth']:,.2f}\n"
        f"- Weekly spending: ${weekly_spending:,.2f}\n"
        f"- Weekly income: ${weekly_income:,.2f}\n"
        f"- Internal transfers (not spending): ${weekly_transfers:,.2f} moved between own accounts this week\n"
        f"- Biggest transaction: {biggest_info['name']} — ${biggest_info['amount']:,.2f} on {biggest_info['date']}\n"
        f"- Category spending: {json.dumps(cat_spending)}\n"
        f"- Budget performance: {json.dumps(weekly_budgets)}\n"
        f"- Goals: {json.dumps(ctx['goals'])}\n"
        f"- Liabilities: {json.dumps(ctx['liabilities'])}\n\n"
        f"Return ONLY valid JSON matching this exact schema — no markdown, no code fences:\n"
        f"{digest_schema}\n\n"
        f"Use my REAL numbers. Be specific and direct. "
        f"The action_item should be the single most impactful thing I can do this week."
    )

    response = client.messages.create(
        model=MODEL,
        max_tokens=2048,
        system=system,
        messages=[{"role": "user", "content": user_msg}],
    )

    text = response.content[0].text.strip()
    if text.startswith("```"):
        text = text.split("\n", 1)[1] if "\n" in text else text[3:]
        if text.endswith("```"):
            text = text[:-3].strip()

    try:
        sections = json.loads(text)
        return sections
    except json.JSONDecodeError:
        logger.warning("Failed to parse weekly digest JSON from Claude response")
        return {
            "headline": "Weekly digest temporarily unavailable",
            "net_worth": {"change": round(nw_change, 2), "change_pct": round(nw_change_pct, 1),
                          "current": round(ctx["net_worth"], 2),
                          "narrative": "Unable to generate narrative at this time."},
            "spending": {"total": round(weekly_spending, 2), "vs_weekly_avg": 0, "on_budget": 0,
                         "over_budget": 0, "over_budget_category": None, "over_budget_amount": 0,
                         "narrative": "Unable to generate narrative at this time."},
            "biggest_transaction": {**biggest_info, "narrative": "Unable to generate narrative at this time."},
            "goals": {"summary": "Unable to generate narrative at this time.", "highlight_goal": None, "progress_change": 0},
            "action_item": {"title": "Try again later", "detail": "The digest could not be generated. Please try again.", "priority": "MEDIUM"},
        }


def _strip_code_fences(text: str) -> str:
    """Strip markdown code fences from a Claude response (fence-tolerant parse)."""
    text = text.strip()
    if text.startswith("```"):
        text = text.split("\n", 1)[1] if "\n" in text else text[3:]
        if text.endswith("```"):
            text = text[:-3].strip()
    return text


# ── Shame-Free Budget Coach ─────────────────────────────────────────


def _budget_coach_context(db: Session) -> dict:
    """Real spending context for the budget coach prompt: top 5 personal
    spending categories over the last 90 days (with monthly averages) and
    the most frequent recent merchants (for trigger relevance)."""
    from app.api.v1.transactions import _non_transfer
    from app.services.recurring_service import normalize_name

    today = _dt.date.today()
    start = today - _dt.timedelta(days=90)

    base = db.query(Transaction).filter(
        Transaction.date >= start,
        Transaction.date <= today,
        Transaction.pending == False,  # noqa: E712
        Transaction.amount > 0,
        _non_transfer(),
        personal_transactions_only(),
    )

    cat_rows = (
        base.filter(Transaction.category.isnot(None))
        .with_entities(Transaction.category, func.sum(Transaction.amount))
        .group_by(Transaction.category)
        .order_by(func.sum(Transaction.amount).desc())
        .limit(5)
        .all()
    )
    top_categories = [
        {
            "category": cat,
            "total_90d": round(float(amt), 2),
            "monthly_avg": round(float(amt) / 3, 2),
        }
        for cat, amt in cat_rows
    ]

    # Frequent recent merchants — grouped by normalized name so the coach can
    # connect the spending trigger to real places money actually goes.
    merchant_groups: dict[str, dict] = {}
    for t in base.all():
        key = normalize_name(t.merchant_name or t.name)
        if not key:
            continue
        g = merchant_groups.setdefault(
            key, {"name": t.merchant_name or t.name, "count": 0, "total": 0.0, "category": t.category or "OTHER"}
        )
        g["count"] += 1
        g["total"] += float(t.amount)
    top_merchants = sorted(merchant_groups.values(), key=lambda m: m["count"], reverse=True)[:10]
    for m in top_merchants:
        m["total"] = round(m["total"], 2)

    return {"top_categories": top_categories, "frequent_merchants": top_merchants}


def generate_budget_coach_plan(
    monthly_income: float,
    fixed_expenses: float,
    spending_trigger: str,
    db: Session,
) -> dict:
    """Generate a shame-free budget coach plan via Claude.

    Returns the parsed plan dict, or raises ValueError on unparseable output
    (caller must NOT persist in that case)."""
    ctx = _budget_coach_context(db)

    system = (
        "You are a practical, shame-free financial coach. Hard rules:\n"
        "- No guilt, no judgment, no moralizing language. Never scold, never "
        "imply the person is bad with money, never use words like 'should have', "
        "'wasteful', 'bad habit', or 'guilty pleasure'.\n"
        "- Spending triggers are human, not character flaws. Work WITH them: "
        "build room for them into the plan instead of banning them.\n"
        "- Tailor the 50/30/20 rule to the ACTUAL numbers given. If fixed "
        "expenses exceed 50% of income, say so plainly and adapt the split "
        "honestly (e.g. 60/25/15 or whatever fits) rather than pretending "
        "50/30/20 works. The allocation note should explain any adaptation.\n"
        "- Be specific: use the person's real dollar amounts, categories, and "
        "merchants. No generic advice.\n"
        "- decline_scripts are short, kind, ready-to-say sentences for turning "
        "down spending situations tied to the trigger (e.g. invitations to eat "
        "out) without shame or over-explaining."
    )

    schema = json.dumps({
        "summary": "2-4 sentence warm, practical overview of the plan",
        "allocation": {
            "needs_pct": 0, "wants_pct": 0, "savings_pct": 0,
            "needs_amount": 0, "wants_amount": 0, "savings_amount": 0,
            "note": "1-2 sentences explaining how/why the split was adapted to their numbers",
        },
        "category_limits": [
            {"category": "CATEGORY", "monthly_limit": 0, "rationale": "why this limit is realistic"}
        ],
        "weekly_review": ["short weekly check-in step", "..."],
        "guilt_free_rules": ["a rule that makes some spending explicitly okay", "..."],
        "decline_scripts": ["a kind ready-to-say sentence", "..."],
    }, indent=2)

    user_msg = (
        f"Build my budget plan.\n\n"
        f"MY INPUTS:\n"
        f"- Monthly income: ${monthly_income:,.2f}\n"
        f"- Fixed expenses (bills, rent, etc.): ${fixed_expenses:,.2f}\n"
        f"- My biggest spending trigger: {spending_trigger}\n\n"
        f"MY REAL SPENDING (last 90 days, personal accounts only):\n"
        f"- Top 5 categories (with monthly averages): {json.dumps(ctx['top_categories'])}\n"
        f"- Most frequent recent merchants (use these to connect the plan to my "
        f"trigger where relevant): {json.dumps(ctx['frequent_merchants'])}\n\n"
        f"Percentages in allocation must sum to 100 and amounts must be "
        f"consistent with my income. category_limits should cover my real top "
        f"categories. weekly_review is 3-5 items, guilt_free_rules 3-5 items, "
        f"decline_scripts 3-5 items.\n\n"
        f"Return ONLY valid JSON matching this exact schema — no markdown, "
        f"no code fences, no extra text:\n{schema}"
    )

    response = client.messages.create(
        model=MODEL,
        max_tokens=3072,
        system=system,
        messages=[{"role": "user", "content": user_msg}],
    )

    text = _strip_code_fences(response.content[0].text)
    try:
        plan = json.loads(text)
    except json.JSONDecodeError:
        logger.warning("Failed to parse budget coach plan JSON from Claude response")
        raise ValueError("AI returned an unparseable budget plan — please try again.")
    if not isinstance(plan, dict):
        raise ValueError("AI returned an unparseable budget plan — please try again.")
    return plan


# ── Monthly Spending Review ─────────────────────────────────────────


def previous_month_label(today: _dt.date | None = None) -> str:
    """Label of the previous full calendar month, e.g. '2026-08'."""
    today = today or _dt.date.today()
    prev_last = today.replace(day=1) - _dt.timedelta(days=1)
    return prev_last.strftime("%Y-%m")


def _month_bounds(label: str) -> tuple[_dt.date, _dt.date]:
    import calendar

    year, month = int(label[:4]), int(label[5:7])
    return (
        _dt.date(year, month, 1),
        _dt.date(year, month, calendar.monthrange(year, month)[1]),
    )


def compute_monthly_review_stats(db: Session) -> dict:
    """Server-side stats for the previous full calendar month.

    All money math is personal (non-business accounts) and non-transfer."""
    from app.api.v1.budgets import _compute_status
    from app.api.v1.transactions import _non_transfer
    from app.services.recurring_service import normalize_name

    month_label = previous_month_label()
    start, end = _month_bounds(month_label)
    prior_label = previous_month_label(start)
    prior_start, prior_end = _month_bounds(prior_label)

    def _personal_query(s: _dt.date, e: _dt.date):
        return db.query(Transaction).filter(
            Transaction.date >= s,
            Transaction.date <= e,
            Transaction.pending == False,  # noqa: E712
            _non_transfer(),
            personal_transactions_only(),
        )

    # Totals for the reviewed month
    month_q = _personal_query(start, end)
    total_spending = round(float(
        month_q.filter(Transaction.amount > 0)
        .with_entities(func.coalesce(func.sum(Transaction.amount), 0))
        .scalar()
    ), 2)
    total_income = round(abs(float(
        month_q.filter(Transaction.amount < 0)
        .with_entities(func.coalesce(func.sum(Transaction.amount), 0))
        .scalar()
    )), 2)

    # Per-category spend vs the month before
    def _cat_spend(s: _dt.date, e: _dt.date) -> dict[str, float]:
        rows = (
            _personal_query(s, e)
            .filter(Transaction.amount > 0)
            .with_entities(func.coalesce(Transaction.category, "OTHER"), func.sum(Transaction.amount))
            .group_by(func.coalesce(Transaction.category, "OTHER"))
            .all()
        )
        return {cat: round(float(amt), 2) for cat, amt in rows}

    cur_cats = _cat_spend(start, end)
    prior_cats = _cat_spend(prior_start, prior_end)
    categories = [
        {
            "category": cat,
            "spent": cur_cats.get(cat, 0.0),
            "prior": prior_cats.get(cat, 0.0),
            "delta": round(cur_cats.get(cat, 0.0) - prior_cats.get(cat, 0.0), 2),
        }
        for cat in sorted(set(cur_cats) | set(prior_cats), key=lambda c: cur_cats.get(c, 0.0), reverse=True)
    ]

    # Budget statuses computed FOR the reviewed month (full month elapsed)
    days_in_month = (end - start).days + 1
    budgets_list = []
    for b in db.query(Budget).filter(Budget.is_active == True).all():  # noqa: E712
        spent = cur_cats.get(b.category, 0.0)
        limit = float(b.monthly_limit)
        if limit > 0:
            status, _projected = _compute_status(spent, limit, days_in_month, days_in_month)
        else:
            status = "EXCEEDED" if spent > 0 else "ON_TRACK"
        budgets_list.append({
            "category": b.category,
            "limit": limit,
            "spent": spent,
            "remaining": round(limit - spent, 2),
            "status": status,
        })

    # Repeated transactions (count >= 2 in the month, by normalized name)
    # and likely duplicate charges (same name + amount within 2 days)
    spend_txns = month_q.filter(Transaction.amount > 0).order_by(Transaction.date.asc()).all()
    groups: dict[str, list] = {}
    for t in spend_txns:
        key = normalize_name(t.merchant_name or t.name)
        if key:
            groups.setdefault(key, []).append(t)

    repeated = []
    duplicates = []
    for key, ts in groups.items():
        display_name = ts[-1].merchant_name or ts[-1].name
        if len(ts) >= 2:
            total = sum(float(t.amount) for t in ts)
            repeated.append({
                "name": display_name,
                "count": len(ts),
                "total": round(total, 2),
                "avg": round(total / len(ts), 2),
            })

        # Duplicate detection: same amount, dates within 2 days of each other
        by_amount: dict[float, list] = {}
        for t in ts:
            by_amount.setdefault(round(float(t.amount), 2), []).append(t)
        for amt, same_amt in by_amount.items():
            if len(same_amt) < 2:
                continue
            same_amt.sort(key=lambda t: t.date)
            cluster = [same_amt[0]]
            for t in same_amt[1:]:
                if (t.date - cluster[-1].date).days <= 2:
                    cluster.append(t)
                else:
                    if len(cluster) >= 2:
                        duplicates.append({
                            "name": display_name,
                            "amount": amt,
                            "dates": [c.date.isoformat() for c in cluster],
                        })
                    cluster = [t]
            if len(cluster) >= 2:
                duplicates.append({
                    "name": display_name,
                    "amount": amt,
                    "dates": [c.date.isoformat() for c in cluster],
                })

    repeated.sort(key=lambda r: r["total"], reverse=True)

    return {
        "month": month_label,
        "prior_month": prior_label,
        "total_income": total_income,
        "total_spending": total_spending,
        "net": round(total_income - total_spending, 2),
        "categories": categories,
        "budgets": budgets_list,
        "repeated_transactions": repeated,
        "possible_duplicates": duplicates,
    }


def generate_monthly_review(db: Session) -> tuple[str, dict]:
    """Generate the AI monthly spending review for the previous calendar month.

    Returns (month_label, content) where content = {"stats": ..., "review": ...}.
    Raises ValueError on unparseable AI output (caller must NOT persist)."""
    stats = compute_monthly_review_stats(db)
    month_label = stats["month"]

    system = (
        "You are a concise, direct financial reviewer writing a monthly "
        "spending review for a personal finance dashboard. Ground every "
        "statement in the numbers provided — never invent figures. Be "
        "specific with dollar amounts. Keep every field short and useful. "
        "No moralizing; state facts and practical next steps."
    )

    schema = json.dumps({
        "headline": "one punchy sentence about the month (max 15 words)",
        "summary": "2-4 sentences summarizing income, spending, and net",
        "overspending": [
            {"category": "CATEGORY", "spent": 0, "vs_prior": 0, "advice": "one practical sentence"}
        ],
        "cut_backs": [
            {"area": "...", "monthly_savings_estimate": 0, "how": "one specific sentence"}
        ],
        "repeated_charges": [
            {"name": "...", "count": 0, "total": 0, "note": "one short observation"}
        ],
        "possible_duplicates": [
            {"name": "...", "amount": 0, "dates": ["YYYY-MM-DD"], "note": "one short sentence — worth double-checking?"}
        ],
        "wins": ["a genuine positive from the data", "..."],
    }, indent=2)

    user_msg = (
        f"Write the monthly spending review for {month_label} (personal "
        f"accounts, transfers excluded).\n\n"
        f"COMPUTED STATS (the only source of truth):\n{json.dumps(stats)}\n\n"
        f"Notes:\n"
        f"- overspending: categories with notable increases vs {stats['prior_month']} "
        f"or EXCEEDED/WARNING budgets; vs_prior is the dollar delta vs the prior month.\n"
        f"- repeated_charges: pick the most notable entries from repeated_transactions.\n"
        f"- possible_duplicates: only echo entries from possible_duplicates above; "
        f"if there are none, return an empty array.\n"
        f"- wins: 2-4 items, real positives only.\n\n"
        f"Return ONLY valid JSON matching this exact schema — no markdown, "
        f"no code fences, no extra text:\n{schema}"
    )

    response = client.messages.create(
        model=MODEL,
        max_tokens=3072,
        system=system,
        messages=[{"role": "user", "content": user_msg}],
    )

    text = _strip_code_fences(response.content[0].text)
    try:
        review = json.loads(text)
    except json.JSONDecodeError:
        logger.warning("Failed to parse monthly review JSON from Claude response")
        raise ValueError("AI returned an unparseable monthly review — please try again.")
    if not isinstance(review, dict):
        raise ValueError("AI returned an unparseable monthly review — please try again.")

    return month_label, {"stats": stats, "review": review}


def insight_chat(
    insight_title: str,
    insight_detail: str,
    message: str,
    history: list[dict],
    db: Session,
) -> tuple[str, int]:
    """Chat about a specific insight with full financial context."""
    ctx = build_financial_context(db)
    base_prompt = _build_system_prompt(ctx)

    system = (
        f"{base_prompt}\n\n"
        f"## Current Focus\n"
        f"The user is asking about a specific financial insight:\n"
        f"INSIGHT: {insight_title}\n"
        f"CONTEXT: {insight_detail}\n\n"
        f"Keep the conversation focused on this specific topic. "
        f"Reference their actual data when answering. "
        f"Be specific — give timelines, dollar amounts, projections."
    )

    messages = []
    for msg in history:
        messages.append({"role": msg["role"], "content": msg["content"]})
    messages.append({"role": "user", "content": message})

    response = client.messages.create(
        model=MODEL,
        max_tokens=1024,
        system=system,
        messages=messages,
    )

    text = response.content[0].text
    tokens = response.usage.output_tokens

    return text, tokens

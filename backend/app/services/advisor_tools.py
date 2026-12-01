"""Anthropic tool schemas + executor for the AI Advisor action chat.

Every executor delegates to the same endpoint functions / shared services the
REST API uses — business rules live there, never here. Executors return
JSON-serializable dicts; all exceptions are caught by execute_tool() and
returned as {"error": "<message>"} so the tool-use loop never 500s.
"""

import datetime as _dt
import logging

from fastapi import HTTPException
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.api.v1 import accounts as accounts_api
from app.api.v1 import bills as bills_api
from app.api.v1 import budgets as budgets_api
from app.api.v1 import goals as goals_api
from app.api.v1 import transactions as transactions_api
from app.models.account import Account
from app.models.bill import Bill
from app.models.budget import Budget
from app.models.goal import Goal
from app.models.merchant_category_memory import MerchantCategoryMemory
from app.models.transaction import Transaction
from app.schemas.account import AccountFlagsUpdate
from app.schemas.bill import BillCreate, BillUpdate
from app.schemas.budget import BudgetCreate, BudgetUpdate
from app.schemas.goal import GoalCreate, GoalUpdate
from app.schemas.transaction import TransactionUpdate
from app.services.networth_service import take_snapshot
from app.services.sync_service import is_syncing, run_full_sync

logger = logging.getLogger(__name__)
# The app never configures the root logger (default level WARNING), which
# would swallow the INFO audit trail below. Give this module's logger its own
# stderr handler only when nothing else is configured, so every write action
# reliably lands in the server logs.
logger.setLevel(logging.INFO)
if not logger.handlers and not logging.getLogger().handlers:
    _handler = logging.StreamHandler()
    _handler.setFormatter(logging.Formatter("%(levelname)s:     [%(name)s] %(message)s"))
    logger.addHandler(_handler)

# Canonical category taxonomy — must stay in sync with
# frontend/src/lib/categories.ts and categorization_service outputs.
CATEGORIES = [
    "INCOME", "HOUSING", "FOOD", "TRANSPORT", "SHOPPING", "SUBSCRIPTIONS",
    "BILLS", "HEALTH", "TRAVEL", "INVESTMENT", "TRANSFER", "PEOPLE", "FEES",
    "GAMBLING", "OTHER",
]

GOAL_TYPES = ["savings", "debt_payoff", "investment", "emergency_fund"]
GOAL_STATUSES = ["active", "completed", "paused"]

SYNC_COOLDOWN_SECONDS = 120

READ_TOOLS = {
    "search_transactions", "list_budgets", "list_goals", "list_bills",
    "list_accounts",
}

# One-click fix-it insights: the only tools an insight "action" may carry and
# that POST /ai/insights/apply will execute. All non-destructive.
INSIGHT_ACTION_TOOLS = {
    "create_budget", "update_budget", "create_goal", "update_goal",
    "create_bill", "trigger_sync", "take_net_worth_snapshot",
}


# ── Tool schemas (Anthropic format) ──────────────────────────────────

def _cat_prop(desc: str = "Transaction category") -> dict:
    return {"type": "string", "enum": CATEGORIES, "description": desc}


TOOLS: list[dict] = [
    # READ
    {
        "name": "search_transactions",
        "description": (
            "Search transactions to find ids, names, amounts and categories "
            "before acting. Matches name/merchant (case-insensitive contains). "
            "Returns at most 25 compact rows, newest first."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "search": {"type": "string", "description": "Text to match against transaction name/merchant"},
                "category": _cat_prop("Filter to this category"),
                "month": {"type": "string", "description": "Filter to a month, format YYYY-MM"},
                "limit": {"type": "integer", "description": "Max rows (default 10, max 25)"},
            },
        },
    },
    {
        "name": "list_budgets",
        "description": "List all budgets with monthly limit, spent so far this month, remaining and status.",
        "input_schema": {"type": "object", "properties": {}},
    },
    {
        "name": "list_goals",
        "description": "List all financial goals with target, current progress and status.",
        "input_schema": {"type": "object", "properties": {}},
    },
    {
        "name": "list_bills",
        "description": "List all tracked bills with their ids, names and amounts.",
        "input_schema": {"type": "object", "properties": {}},
    },
    {
        "name": "list_accounts",
        "description": "List all accounts with id, name, type, balance, business flag and source (plaid/manual).",
        "input_schema": {"type": "object", "properties": {}},
    },
    # WRITE
    {
        "name": "create_budget",
        "description": "Create a monthly budget for a category. Fails if a budget for that category already exists.",
        "input_schema": {
            "type": "object",
            "properties": {
                "category": _cat_prop("Category to budget"),
                "monthly_limit": {"type": "number", "description": "Monthly spending limit in dollars (> 0)"},
            },
            "required": ["category", "monthly_limit"],
        },
    },
    {
        "name": "update_budget",
        "description": "Change the monthly limit of an existing budget, identified by its category.",
        "input_schema": {
            "type": "object",
            "properties": {
                "category": _cat_prop("Category of the existing budget"),
                "monthly_limit": {"type": "number", "description": "New monthly limit in dollars (> 0)"},
            },
            "required": ["category", "monthly_limit"],
        },
    },
    {
        "name": "create_goal",
        "description": (
            "Create a financial goal. Optionally link it to an account "
            "(linked_account_id from list_accounts) so its current amount "
            "auto-tracks that account's live balance."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "name": {"type": "string", "description": "Goal name"},
                "target_amount": {"type": "number", "description": "Target amount in dollars (> 0)"},
                "goal_type": {"type": "string", "enum": GOAL_TYPES, "description": "Goal type (default savings)"},
                "target_date": {"type": "string", "description": "Optional target date, YYYY-MM-DD"},
                "linked_account_id": {
                    "type": ["integer", "null"],
                    "description": (
                        "Optional account id (from list_accounts) to auto-track this "
                        "goal from — progress then mirrors that account's balance."
                    ),
                },
            },
            "required": ["name", "target_amount"],
        },
    },
    {
        "name": "update_goal",
        "description": (
            "Update an existing goal's target amount, current amount, status, "
            "target date, or linked account. Pass linked_account_id (from "
            "list_accounts) to auto-track the goal from that account's balance, "
            "or null to unlink it. current_amount cannot be set manually while "
            "a goal is linked (it is auto-tracked)."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "goal_id": {"type": "integer", "description": "Goal id (from list_goals)"},
                "target_amount": {"type": "number"},
                "current_amount": {"type": "number"},
                "status": {"type": "string", "enum": GOAL_STATUSES},
                "target_date": {"type": "string", "description": "YYYY-MM-DD"},
                "linked_account_id": {
                    "type": ["integer", "null"],
                    "description": (
                        "Account id to auto-track this goal from (from "
                        "list_accounts), or null to unlink and track manually."
                    ),
                },
            },
            "required": ["goal_id"],
        },
    },
    {
        "name": "set_transaction_category",
        "description": (
            "Set the category of a single transaction (marks it manually "
            "categorized and teaches merchant memory so future syncs follow)."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "transaction_id": {"type": "integer", "description": "Transaction id (from search_transactions)"},
                "category": _cat_prop("New category"),
            },
            "required": ["transaction_id", "category"],
        },
    },
    {
        "name": "recategorize_merchant",
        "description": (
            "Bulk-recategorize every transaction whose name or merchant "
            "contains the given text (case-insensitive). Also stores merchant "
            "memory so future syncs keep the new category. Returns the count."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "merchant_or_name": {"type": "string", "description": "Merchant/name text to match (contains)"},
                "category": _cat_prop("New category"),
            },
            "required": ["merchant_or_name", "category"],
        },
    },
    {
        "name": "create_bill",
        "description": "Add a tracked bill. Amount may be null if unknown.",
        "input_schema": {
            "type": "object",
            "properties": {
                "name": {"type": "string", "description": "Bill name"},
                "amount": {"type": ["number", "null"], "description": "Monthly amount in dollars, or null"},
            },
            "required": ["name"],
        },
    },
    {
        "name": "update_bill",
        "description": "Update a bill's name and/or amount.",
        "input_schema": {
            "type": "object",
            "properties": {
                "bill_id": {"type": "integer", "description": "Bill id (from list_bills)"},
                "name": {"type": "string"},
                "amount": {"type": "number"},
            },
            "required": ["bill_id"],
        },
    },
    {
        "name": "set_account_business",
        "description": (
            "Flag or unflag an account as a business account (business "
            "activity is excluded from personal income/spending stats)."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "account_id": {"type": "integer", "description": "Account id (from list_accounts)"},
                "is_business": {"type": "boolean"},
            },
            "required": ["account_id", "is_business"],
        },
    },
    {
        "name": "trigger_sync",
        "description": (
            "Run a full Plaid sync (balances, transactions, holdings) for all "
            "linked accounts. Read-only against the banks — no money moves. "
            "Refused if a sync ran less than 2 minutes ago."
        ),
        "input_schema": {"type": "object", "properties": {}},
    },
    {
        "name": "take_net_worth_snapshot",
        "description": "Record today's net worth snapshot from current account balances.",
        "input_schema": {"type": "object", "properties": {}},
    },
    # DESTRUCTIVE — require confirmed=true
    {
        "name": "delete_budget",
        "description": (
            "Delete a budget by category. DESTRUCTIVE: first call with "
            "confirmed=false to get a confirmation prompt, ask the user, and "
            "only pass confirmed=true after the user explicitly says yes."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "category": _cat_prop("Category of the budget to delete"),
                "confirmed": {"type": "boolean", "description": "Must be true, and only after the user confirmed in chat"},
            },
            "required": ["category"],
        },
    },
    {
        "name": "delete_goal",
        "description": (
            "Delete a goal by id. DESTRUCTIVE: only pass confirmed=true after "
            "the user explicitly confirms in chat."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "goal_id": {"type": "integer"},
                "confirmed": {"type": "boolean"},
            },
            "required": ["goal_id"],
        },
    },
    {
        "name": "delete_bill",
        "description": (
            "Delete a bill by id. DESTRUCTIVE: only pass confirmed=true after "
            "the user explicitly confirms in chat."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "bill_id": {"type": "integer"},
                "confirmed": {"type": "boolean"},
            },
            "required": ["bill_id"],
        },
    },
]


# ── Helpers ──────────────────────────────────────────────────────────

def _validate_category(category: str) -> str:
    cat = (category or "").strip().upper()
    if cat not in CATEGORIES:
        raise ValueError(
            f"Unknown category '{category}'. Valid categories: {', '.join(CATEGORIES)}"
        )
    return cat


def _parse_date(value: str | None, field: str) -> _dt.date | None:
    if value in (None, ""):
        return None
    try:
        return _dt.date.fromisoformat(value)
    except ValueError:
        raise ValueError(f"{field} must be YYYY-MM-DD, got '{value}'")


def _find_budget(db: Session, category: str) -> Budget:
    cat = _validate_category(category)
    budget = db.query(Budget).filter(func.upper(Budget.category) == cat).first()
    if not budget:
        raise ValueError(f"No budget exists for category {cat}")
    return budget


def _money(v) -> str:
    return f"${float(v):,.2f}".rstrip("0").rstrip(".")


# ── Read executors ───────────────────────────────────────────────────

def _search_transactions(db: Session, args: dict) -> dict:
    limit = min(int(args.get("limit") or 10), 25)
    query = db.query(Transaction)

    search = (args.get("search") or "").strip()
    if search:
        pattern = f"%{search}%"
        query = query.filter(or_(
            Transaction.name.ilike(pattern),
            Transaction.merchant_name.ilike(pattern),
        ))
    if args.get("category"):
        query = query.filter(Transaction.category == _validate_category(args["category"]))
    month = (args.get("month") or "").strip()
    if month:
        import calendar
        try:
            year, mon = int(month[:4]), int(month[5:7])
            start = _dt.date(year, mon, 1)
            end = _dt.date(year, mon, calendar.monthrange(year, mon)[1])
        except (ValueError, IndexError):
            raise ValueError(f"month must be YYYY-MM, got '{month}'")
        query = query.filter(Transaction.date >= start, Transaction.date <= end)

    total = query.count()
    rows = (
        query.order_by(Transaction.date.desc(), Transaction.id.desc())
        .limit(limit)
        .all()
    )
    return {
        "total_matches": total,
        "transactions": [
            {
                "id": t.id,
                "date": t.date.isoformat(),
                "name": t.merchant_name or t.name,
                "amount": float(t.amount),
                "category": t.category or "OTHER",
            }
            for t in rows
        ],
    }


def _list_budgets(db: Session, args: dict) -> dict:
    budgets = budgets_api.list_budgets(db=db)
    return {
        "budgets": [
            {
                "id": b.id,
                "category": b.category,
                "monthly_limit": float(b.monthly_limit),
                "spent_this_month": b.spent_this_month,
                "remaining": b.remaining,
                "status": b.status,
                "is_active": b.is_active,
            }
            for b in budgets
        ]
    }


def _list_goals(db: Session, args: dict) -> dict:
    goals = goals_api.list_goals(status=None, goal_type=None, db=db)
    return {
        "goals": [
            {
                "id": g.id,
                "name": g.name,
                "goal_type": g.goal_type,
                "target_amount": float(g.target_amount),
                "current_amount": float(g.current_amount),
                "progress_pct": g.progress_pct,
                "status": g.status,
                "target_date": g.target_date.isoformat() if g.target_date else None,
                "linked_account_id": g.linked_account_id,
                "linked_account_name": g.linked_account_name,
                "auto_tracked": g.auto_tracked,
            }
            for g in goals
        ]
    }


def _list_bills(db: Session, args: dict) -> dict:
    bills = bills_api.list_bills(db=db)
    return {
        "bills": [
            {"id": b.id, "name": b.name, "amount": float(b.amount) if b.amount is not None else None}
            for b in bills
        ]
    }


def _list_accounts(db: Session, args: dict) -> dict:
    accounts = accounts_api.list_accounts(db=db)
    return {
        "accounts": [
            {
                "id": a.id,
                "name": a.name,
                "type": a.type,
                "balance": float(a.current_balance or 0),
                "is_business": a.is_business,
                "source": a.source,
            }
            for a in accounts
        ]
    }


# ── Write executors ──────────────────────────────────────────────────

def _create_budget(db: Session, args: dict) -> dict:
    cat = _validate_category(args["category"])
    limit = float(args["monthly_limit"])
    out = budgets_api.create_budget(BudgetCreate(category=cat, monthly_limit=limit), db=db)
    return {
        "created": True,
        "budget": {"id": out.id, "category": out.category, "monthly_limit": float(out.monthly_limit),
                   "spent_this_month": out.spent_this_month, "status": out.status},
    }


def _update_budget(db: Session, args: dict) -> dict:
    budget = _find_budget(db, args["category"])
    old_limit = float(budget.monthly_limit)
    out = budgets_api.update_budget(
        budget.id, BudgetUpdate(monthly_limit=float(args["monthly_limit"])), db=db
    )
    return {
        "updated": True,
        "previous_monthly_limit": old_limit,
        "budget": {"id": out.id, "category": out.category, "monthly_limit": float(out.monthly_limit),
                   "spent_this_month": out.spent_this_month, "status": out.status},
    }


def _create_goal(db: Session, args: dict) -> dict:
    goal_type = (args.get("goal_type") or "savings").strip().lower()
    if goal_type not in GOAL_TYPES:
        raise ValueError(f"goal_type must be one of {', '.join(GOAL_TYPES)}")
    linked_account_id = args.get("linked_account_id")
    out = goals_api.create_goal(
        GoalCreate(
            name=args["name"],
            goal_type=goal_type,
            target_amount=float(args["target_amount"]),
            target_date=_parse_date(args.get("target_date"), "target_date"),
            linked_account_id=int(linked_account_id) if linked_account_id is not None else None,
        ),
        db=db,
    )
    return {
        "created": True,
        "goal": {"id": out.id, "name": out.name, "goal_type": out.goal_type,
                 "target_amount": float(out.target_amount),
                 "current_amount": float(out.current_amount), "status": out.status,
                 "target_date": out.target_date.isoformat() if out.target_date else None,
                 "linked_account_id": out.linked_account_id,
                 "linked_account_name": out.linked_account_name,
                 "auto_tracked": out.auto_tracked},
    }


def _update_goal(db: Session, args: dict) -> dict:
    fields: dict = {}
    if args.get("target_amount") is not None:
        fields["target_amount"] = float(args["target_amount"])
    if args.get("current_amount") is not None:
        fields["current_amount"] = float(args["current_amount"])
    if args.get("status") is not None:
        status = str(args["status"]).strip().lower()
        if status not in GOAL_STATUSES:
            raise ValueError(f"status must be one of {', '.join(GOAL_STATUSES)}")
        fields["status"] = status
    if args.get("target_date") is not None:
        fields["target_date"] = _parse_date(args["target_date"], "target_date")
    if "linked_account_id" in args:
        # Explicit null unlinks the goal from its account
        link = args["linked_account_id"]
        fields["linked_account_id"] = int(link) if link is not None else None
    if not fields:
        raise ValueError(
            "No fields to update — pass target_amount, current_amount, status, "
            "target_date, or linked_account_id"
        )
    out = goals_api.update_goal(int(args["goal_id"]), GoalUpdate(**fields), db=db)
    return {
        "updated": True,
        "changed_fields": sorted(fields),
        "goal": {"id": out.id, "name": out.name,
                 "target_amount": float(out.target_amount),
                 "current_amount": float(out.current_amount),
                 "progress_pct": out.progress_pct, "status": out.status,
                 "target_date": out.target_date.isoformat() if out.target_date else None,
                 "linked_account_id": out.linked_account_id,
                 "linked_account_name": out.linked_account_name,
                 "auto_tracked": out.auto_tracked},
    }


def _set_transaction_category(db: Session, args: dict) -> dict:
    cat = _validate_category(args["category"])
    txn_id = int(args["transaction_id"])
    txn = db.get(Transaction, txn_id)
    if not txn:
        raise ValueError(f"Transaction {txn_id} not found")
    old_category = txn.category
    # Same path as PATCH /transactions/{id} — includes merchant-memory
    # learning and the retroactive fix of same-merchant OTHER transactions.
    out = transactions_api.update_transaction(txn_id, TransactionUpdate(category=cat), db=db)
    return {
        "updated": True,
        "transaction": {"id": out.id, "name": out.merchant_name or out.name,
                        "amount": float(out.amount), "date": out.date.isoformat(),
                        "old_category": old_category, "new_category": out.category},
    }


def _recategorize_merchant(db: Session, args: dict) -> dict:
    cat = _validate_category(args["category"])
    term = (args.get("merchant_or_name") or "").strip()
    if not term:
        raise ValueError("merchant_or_name cannot be empty")

    pattern = f"%{term}%"
    txns = (
        db.query(Transaction)
        .filter(or_(Transaction.name.ilike(pattern), Transaction.merchant_name.ilike(pattern)))
        .all()
    )
    if not txns:
        return {"updated_count": 0, "message": f"No transactions match '{term}'"}

    for t in txns:
        t.category = cat
        t.manually_categorized = True

    # Store merchant memory for every distinct matched merchant name so future
    # syncs (categorize_transaction priority 1) keep the new category. Fall
    # back to the search term when matches carry no merchant_name.
    merchant_keys = {t.merchant_name.lower().strip() for t in txns if t.merchant_name}
    if not merchant_keys:
        merchant_keys = {term.lower()}
    now = _dt.datetime.utcnow()
    for key in merchant_keys:
        memory = (
            db.query(MerchantCategoryMemory)
            .filter(MerchantCategoryMemory.merchant_name == key)
            .first()
        )
        if memory:
            memory.category = cat
            memory.override_count += 1
            memory.last_updated = now
        else:
            db.add(MerchantCategoryMemory(merchant_name=key, category=cat))

    db.commit()
    return {
        "updated_count": len(txns),
        "new_category": cat,
        "merchant_memory_stored_for": sorted(merchant_keys),
    }


def _create_bill(db: Session, args: dict) -> dict:
    amount = args.get("amount")
    out = bills_api.create_bill(
        BillCreate(name=args["name"], amount=float(amount) if amount is not None else None), db=db
    )
    return {
        "created": True,
        "bill": {"id": out.id, "name": out.name,
                 "amount": float(out.amount) if out.amount is not None else None},
    }


def _update_bill(db: Session, args: dict) -> dict:
    fields: dict = {}
    if args.get("name") is not None:
        fields["name"] = str(args["name"])
    if args.get("amount") is not None:
        fields["amount"] = float(args["amount"])
    if not fields:
        raise ValueError("No fields to update — pass name and/or amount")
    out = bills_api.update_bill(int(args["bill_id"]), BillUpdate(**fields), db=db)
    return {
        "updated": True,
        "bill": {"id": out.id, "name": out.name,
                 "amount": float(out.amount) if out.amount is not None else None},
    }


def _set_account_business(db: Session, args: dict) -> dict:
    out = accounts_api.update_account_flags(
        int(args["account_id"]), AccountFlagsUpdate(is_business=bool(args["is_business"])), db=db
    )
    return {
        "updated": True,
        "account": {"id": out.id, "name": out.name, "is_business": out.is_business},
    }


def _trigger_sync(db: Session, args: dict) -> dict:
    if is_syncing():
        return {"skipped": True, "reason": "A sync is already running right now."}
    last_synced = db.query(func.max(Account.last_synced)).scalar()
    if last_synced:
        elapsed = (_dt.datetime.utcnow() - last_synced).total_seconds()
        if elapsed < SYNC_COOLDOWN_SECONDS:
            return {
                "skipped": True,
                "reason": (
                    f"A sync ran {int(elapsed)} seconds ago — syncs are limited "
                    f"to once every {SYNC_COOLDOWN_SECONDS // 60} minutes."
                ),
            }
    result = run_full_sync(db)
    return {
        "synced": True,
        "accounts_updated": result["accounts_updated"],
        "transactions_added": result["transactions_added"],
        "transactions_modified": result["transactions_modified"],
        "transactions_removed": result["transactions_removed"],
        "errors": result["errors"],
        "items_needing_relink": result["items_needing_relink"],
    }


def _take_net_worth_snapshot(db: Session, args: dict) -> dict:
    snap = take_snapshot(db)
    return {
        "snapshot": {
            "date": snap.date.isoformat(),
            "net_worth": float(snap.net_worth),
            "total_assets": float(snap.total_assets),
            "total_liabilities": float(snap.total_liabilities),
        }
    }


# ── Destructive executors (require confirmed=true) ───────────────────

def _delete_budget(db: Session, args: dict) -> dict:
    budget = _find_budget(db, args["category"])
    if args.get("confirmed") is not True:
        return {
            "needs_confirmation": True,
            "what": (
                f"Delete the {budget.category} budget "
                f"({_money(budget.monthly_limit)}/mo). This cannot be undone."
            ),
        }
    category, limit = budget.category, float(budget.monthly_limit)
    budgets_api.delete_budget(budget.id, db=db)
    return {"deleted": True, "category": category, "monthly_limit": limit}


def _delete_goal(db: Session, args: dict) -> dict:
    goal_id = int(args["goal_id"])
    goal = db.get(Goal, goal_id)
    if not goal:
        raise ValueError(f"Goal {goal_id} not found")
    if args.get("confirmed") is not True:
        return {
            "needs_confirmation": True,
            "what": (
                f"Delete goal '{goal.name}' ({_money(goal.current_amount or 0)} of "
                f"{_money(goal.target_amount or 0)} saved). This cannot be undone."
            ),
        }
    name = goal.name
    goals_api.delete_goal(goal_id, db=db)
    return {"deleted": True, "goal_id": goal_id, "name": name}


def _delete_bill(db: Session, args: dict) -> dict:
    bill_id = int(args["bill_id"])
    bill = db.get(Bill, bill_id)
    if not bill:
        raise ValueError(f"Bill {bill_id} not found")
    if args.get("confirmed") is not True:
        amount = f" ({_money(bill.amount)}/mo)" if bill.amount is not None else ""
        return {
            "needs_confirmation": True,
            "what": f"Delete bill '{bill.name}'{amount}. This cannot be undone.",
        }
    name = bill.name
    bills_api.delete_bill(bill_id, db=db)
    return {"deleted": True, "bill_id": bill_id, "name": name}


# ── Dispatch ─────────────────────────────────────────────────────────

_EXECUTORS = {
    "search_transactions": _search_transactions,
    "list_budgets": _list_budgets,
    "list_goals": _list_goals,
    "list_bills": _list_bills,
    "list_accounts": _list_accounts,
    "create_budget": _create_budget,
    "update_budget": _update_budget,
    "create_goal": _create_goal,
    "update_goal": _update_goal,
    "set_transaction_category": _set_transaction_category,
    "recategorize_merchant": _recategorize_merchant,
    "create_bill": _create_bill,
    "update_bill": _update_bill,
    "set_account_business": _set_account_business,
    "trigger_sync": _trigger_sync,
    "take_net_worth_snapshot": _take_net_worth_snapshot,
    "delete_budget": _delete_budget,
    "delete_goal": _delete_goal,
    "delete_bill": _delete_bill,
}


def _summarize(name: str, args: dict, result: dict) -> str:
    """Short human line with the key numbers for the actions list."""
    if "error" in result:
        return f"{name.upper()} FAILED: {result['error']}"
    if result.get("needs_confirmation"):
        return f"CONFIRMATION NEEDED: {result['what']}"
    if result.get("skipped"):
        return f"SYNC SKIPPED: {result['reason']}"

    if name == "search_transactions":
        return f"SEARCHED TRANSACTIONS: {result['total_matches']} match(es)"
    if name == "list_budgets":
        return f"LISTED {len(result['budgets'])} BUDGETS"
    if name == "list_goals":
        return f"LISTED {len(result['goals'])} GOALS"
    if name == "list_bills":
        return f"LISTED {len(result['bills'])} BILLS"
    if name == "list_accounts":
        return f"LISTED {len(result['accounts'])} ACCOUNTS"
    if name == "create_budget":
        b = result["budget"]
        return f"CREATED BUDGET: {b['category']} {_money(b['monthly_limit'])}/mo"
    if name == "update_budget":
        b = result["budget"]
        return (f"UPDATED BUDGET: {b['category']} "
                f"{_money(result['previous_monthly_limit'])}/mo → {_money(b['monthly_limit'])}/mo")
    if name == "create_goal":
        g = result["goal"]
        linked = f" — auto-tracked from {g['linked_account_name']}" if g.get("linked_account_name") else ""
        return f"CREATED GOAL: '{g['name']}' target {_money(g['target_amount'])}{linked}"
    if name == "update_goal":
        g = result["goal"]
        linked = f", auto-tracked from {g['linked_account_name']}" if g.get("linked_account_name") else ""
        return (f"UPDATED GOAL: '{g['name']}' ({', '.join(result['changed_fields'])}) — "
                f"{_money(g['current_amount'])} of {_money(g['target_amount'])}, {g['status']}{linked}")
    if name == "set_transaction_category":
        t = result["transaction"]
        return (f"RECATEGORIZED TRANSACTION #{t['id']}: '{t['name']}' "
                f"{t['old_category']} → {t['new_category']}")
    if name == "recategorize_merchant":
        return (f"RECATEGORIZED {result['updated_count']} TRANSACTIONS: "
                f"'{args.get('merchant_or_name', '')}' → {result.get('new_category', '')}")
    if name == "create_bill":
        b = result["bill"]
        amt = f" {_money(b['amount'])}/mo" if b["amount"] is not None else ""
        return f"CREATED BILL: '{b['name']}'{amt}"
    if name == "update_bill":
        b = result["bill"]
        amt = f" {_money(b['amount'])}/mo" if b["amount"] is not None else ""
        return f"UPDATED BILL: '{b['name']}'{amt}"
    if name == "set_account_business":
        a = result["account"]
        flag = "BUSINESS" if a["is_business"] else "PERSONAL"
        return f"MARKED ACCOUNT '{a['name']}' AS {flag}"
    if name == "trigger_sync":
        return (f"SYNCED: {result['accounts_updated']} accounts, "
                f"+{result['transactions_added']} added, "
                f"{result['transactions_modified']} modified, "
                f"{result['transactions_removed']} removed")
    if name == "take_net_worth_snapshot":
        s = result["snapshot"]
        return f"NET WORTH SNAPSHOT: {_money(s['net_worth'])} on {s['date']}"
    if name == "delete_budget":
        return f"DELETED BUDGET: {result['category']} ({_money(result['monthly_limit'])}/mo)"
    if name == "delete_goal":
        return f"DELETED GOAL: '{result['name']}'"
    if name == "delete_bill":
        return f"DELETED BILL: '{result['name']}'"
    return name.upper()


def execute_tool(db: Session, name: str, args: dict) -> tuple[dict, dict]:
    """Execute one tool call. Returns (result, action_record).

    Never raises — any failure comes back as {"error": "..."} so the
    tool-use loop can keep the conversation going.
    """
    args = args or {}
    executor = _EXECUTORS.get(name)
    if executor is None:
        result = {"error": f"Unknown tool: {name}"}
    else:
        try:
            result = executor(db, args)
        except HTTPException as e:  # endpoint-level validation (404/409/...)
            db.rollback()
            result = {"error": str(e.detail)}
        except (ValueError, TypeError, KeyError) as e:
            db.rollback()
            result = {"error": str(e)}
        except Exception as e:
            logger.exception("Advisor tool %s failed", name)
            db.rollback()
            result = {"error": f"{type(e).__name__}: {e}"}

    if "error" in result:
        status = "error"
    elif result.get("needs_confirmation"):
        status = "needs_confirmation"
    else:
        status = "done"

    summary = _summarize(name, args, result)
    action: dict = {
        "tool": name,
        "summary": summary,
        "status": status,
        "detail": result.get("error") or result.get("what") or result.get("reason"),
    }
    if name in READ_TOOLS:
        action["read"] = True

    # Audit trail: every completed write action is logged at INFO
    if name not in READ_TOOLS and status == "done":
        logger.info("AI advisor action: %s", summary)

    return result, action

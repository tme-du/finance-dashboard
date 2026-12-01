import datetime as _dt
import logging
import threading

from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models.account import Account
from app.models.plaid_item import PlaidItem
from app.models.transaction import Transaction
from app.services import plaid_service
from app.services.categorization_service import categorize_transaction
from app.services.investment_service import sync_investments
from app.services.networth_service import take_snapshot

logger = logging.getLogger(__name__)

# Module-level flag so /plaid/sync-status can report an in-flight sync.
_sync_lock = threading.Lock()
_syncing = False


def is_syncing() -> bool:
    return _syncing


def _set_syncing(value: bool) -> None:
    global _syncing
    with _sync_lock:
        _syncing = value


def get_or_create_item(db: Session, access_token: str, item_id: str | None = None) -> PlaidItem:
    """Fetch the PlaidItem row for an access token, creating it if missing.

    Re-linking issues a fresh access token for the same Plaid item, so match
    on item_id first and refresh the stored token.
    """
    item = None
    if item_id:
        item = db.query(PlaidItem).filter(PlaidItem.item_id == item_id).first()
    if not item:
        item = db.query(PlaidItem).filter(PlaidItem.access_token == access_token).first()
    if not item:
        item = PlaidItem(access_token=access_token, item_id=item_id)
        db.add(item)
        db.flush()
    else:
        item.access_token = access_token
        if item_id and not item.item_id:
            item.item_id = item_id
    return item


def _item_display_name(db: Session, access_token: str) -> str:
    """Institution (or account) name for an access token, for error reporting."""
    acct = (
        db.query(Account)
        .filter(Account.plaid_access_token == access_token)
        .first()
    )
    if not acct:
        return "Unknown institution"
    if acct.institution:
        return acct.institution.name
    return acct.name


def _upsert_transaction(db: Session, t: dict, db_account_id: int) -> tuple[int, int]:
    """Insert or update a single Plaid transaction. Returns (added, modified) as 0/1."""
    # A posted transaction replaces its pending counterpart — drop the stale row
    pending_id = t.get("pending_transaction_id")
    if pending_id:
        db.query(Transaction).filter(
            Transaction.plaid_transaction_id == pending_id
        ).delete(synchronize_session=False)

    plaid_cat = t.get("personal_finance_category") or t.get("category")
    existing = (
        db.query(Transaction)
        .filter(Transaction.plaid_transaction_id == t["transaction_id"])
        .first()
    )
    if existing:
        existing.account_id = db_account_id
        existing.amount = t["amount"]
        existing.date = t["date"]
        existing.name = t["name"]
        existing.merchant_name = t["merchant_name"]
        existing.plaid_category = plaid_cat
        existing.subcategory = t["subcategory"]
        existing.pending = t["pending"]
        if not existing.manually_categorized:
            existing.category = categorize_transaction(
                t["name"],
                plaid_category=plaid_cat,
                merchant_name=t["merchant_name"],
                db=db,
            )
        return 0, 1

    db.add(
        Transaction(
            account_id=db_account_id,
            plaid_transaction_id=t["transaction_id"],
            amount=t["amount"],
            date=t["date"],
            name=t["name"],
            merchant_name=t["merchant_name"],
            category=categorize_transaction(
                t["name"],
                plaid_category=plaid_cat,
                merchant_name=t["merchant_name"],
                db=db,
            ),
            plaid_category=plaid_cat,
            subcategory=t["subcategory"],
            pending=t["pending"],
        )
    )
    return 1, 0


def sync_item_transactions(db: Session, item: PlaidItem, acct_id_map: dict[str, int]) -> dict:
    """Run the /transactions/sync cursor loop for one item.

    Persists the cursor after each successful batch, so an interrupted sync
    resumes where it left off. Returns added/modified/removed counts.
    """
    counts = {"added": 0, "modified": 0, "removed": 0}
    cursor = item.sync_cursor or ""
    has_more = True

    while has_more:
        page = plaid_service.sync_transactions(item.access_token, cursor)

        for t in page["added"] + page["modified"]:
            db_account_id = acct_id_map.get(t["account_id"])
            if not db_account_id:
                continue
            try:
                with db.begin_nested():
                    added, modified = _upsert_transaction(db, t, db_account_id)
                counts["added"] += added
                counts["modified"] += modified
            except IntegrityError:
                logger.warning(
                    "Skipping transaction %s — integrity error on upsert",
                    t["transaction_id"],
                )

        for r in page["removed"]:
            counts["removed"] += (
                db.query(Transaction)
                .filter(Transaction.plaid_transaction_id == r["transaction_id"])
                .delete(synchronize_session=False)
            )

        cursor = page["next_cursor"]
        has_more = page["has_more"]
        item.sync_cursor = cursor
        db.commit()  # persist cursor + batch atomically

    return counts


def run_full_sync(db: Session) -> dict:
    """Sync balances, transactions and holdings for all linked accounts.

    Shared by the manual /plaid/sync endpoint and the daily scheduler job.
    """
    _set_syncing(True)
    try:
        return _run_full_sync(db)
    finally:
        _set_syncing(False)


def _run_full_sync(db: Session) -> dict:
    accounts = (
        db.query(Account)
        .filter(Account.plaid_access_token.isnot(None))
        .all()
    )

    token_accounts: dict[str, list[Account]] = {}
    for acct in accounts:
        token_accounts.setdefault(acct.plaid_access_token, []).append(acct)

    total_updated = 0
    totals = {"added": 0, "modified": 0, "removed": 0}
    errors: list[dict] = []

    for access_token, accts in token_accounts.items():
        item = get_or_create_item(db, access_token)
        name = _item_display_name(db, access_token)

        # ── Update balances ───────────────────────────────────────
        try:
            fresh = plaid_service.fetch_accounts(access_token)
        except Exception as e:
            db.rollback()
            code = plaid_service.get_plaid_error_code(e)
            if code == "ITEM_LOGIN_REQUIRED":
                item.needs_relink = True
                db.commit()
            logger.warning("Balance fetch failed for %s: %s", name, e)
            errors.append({"item": name, "stage": "balances", "error": code or str(e)})
            continue

        fresh_map = {a["account_id"]: a for a in fresh}
        now = _dt.datetime.utcnow()
        for acct in accts:
            data = fresh_map.get(acct.plaid_account_id)
            if data:
                acct.current_balance = data["current_balance"]
                acct.available_balance = data["available_balance"]
                acct.last_synced = now
                total_updated += 1

        # ── Sync transactions (cursor loop) ───────────────────────
        acct_id_map = {a.plaid_account_id: a.id for a in accts}
        try:
            counts = sync_item_transactions(db, item, acct_id_map)
            for key in totals:
                totals[key] += counts[key]
        except Exception as e:
            db.rollback()
            code = plaid_service.get_plaid_error_code(e)
            if code == "ITEM_LOGIN_REQUIRED":
                item.needs_relink = True
                db.commit()
            logger.warning("Transaction sync failed for %s: %s", name, e)
            errors.append({"item": name, "stage": "transactions", "error": code or str(e)})
            continue

        # ── Sync investment holdings (best-effort) ────────────────
        try:
            sync_investments(access_token, acct_id_map, db)
        except Exception as e:
            db.rollback()
            logger.warning("Investment sync failed for %s: %s", name, e)
            errors.append({"item": name, "stage": "investments", "error": str(e)})

        item.needs_relink = False
        item.last_synced = _dt.datetime.utcnow()
        db.commit()

    # ── Post-sync net worth snapshot (upserts per date) ───────────
    try:
        take_snapshot(db)
    except Exception as e:
        db.rollback()
        logger.warning("Post-sync snapshot failed: %s", e)

    return {
        "accounts_updated": total_updated,
        "transactions_added": totals["added"],
        "transactions_modified": totals["modified"],
        "transactions_removed": totals["removed"],
        "errors": errors,
        "items_needing_relink": get_items_needing_relink(db),
    }


def get_items_needing_relink(db: Session) -> list[str]:
    """Institution/account names for items flagged as needing a Plaid re-link."""
    names = []
    items = db.query(PlaidItem).filter(PlaidItem.needs_relink == True).all()  # noqa: E712
    for item in items:
        names.append(_item_display_name(db, item.access_token))
    return names


def get_sync_status(db: Session) -> dict:
    """Status payload polled by the frontend."""
    last_synced = db.query(func.max(Account.last_synced)).scalar()
    return {
        "last_synced": last_synced.isoformat() if last_synced else None,
        "syncing": is_syncing(),
        "items_needing_relink": get_items_needing_relink(db),
    }

import logging
from datetime import datetime
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.models.account import Account
from app.models.institution import Institution
from app.services import plaid_service, sync_service
from app.services.networth_service import take_snapshot

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/plaid", tags=["plaid"])


# ── Request / Response schemas ────────────────────────────────────────


class LinkTokenResponse(BaseModel):
    link_token: str


class ExchangeTokenRequest(BaseModel):
    public_token: str
    institution_id: str  # Plaid institution ID from Link onSuccess metadata


class ExchangeTokenResponse(BaseModel):
    institution: str
    accounts_linked: int
    transactions_pending: bool = False


class SyncResponse(BaseModel):
    accounts_updated: int
    transactions_added: int
    transactions_modified: int = 0
    transactions_removed: int = 0
    errors: list[dict] = []
    items_needing_relink: list[str] = []


class SyncStatusResponse(BaseModel):
    last_synced: Optional[str]
    syncing: bool
    items_needing_relink: list[str]


# ── Routes ────────────────────────────────────────────────────────────


@router.post("/link-token", response_model=LinkTokenResponse)
def create_link_token():
    """Generate a Plaid Link token for the frontend to open the Link UI."""
    try:
        link_token = plaid_service.create_link_token(user_id="mabaje-family")
        return LinkTokenResponse(link_token=link_token)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Plaid error: {e}")


@router.post("/exchange-token", response_model=ExchangeTokenResponse)
def exchange_token(body: ExchangeTokenRequest, db: Session = Depends(get_db)):
    """Exchange a public token for an access token and persist institution + accounts."""
    try:
        token_data = plaid_service.exchange_public_token(body.public_token)
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Token exchange failed: {e}")

    access_token = token_data["access_token"]

    # ── Upsert institution ────────────────────────────────────────
    institution = (
        db.query(Institution)
        .filter_by(plaid_institution_id=body.institution_id)
        .first()
    )
    if not institution:
        try:
            inst_data = plaid_service.fetch_institution(body.institution_id)
        except Exception as e:
            logger.warning("Institution fetch failed for %s: %s", body.institution_id, e)
            inst_data = {"name": "Unknown Institution", "logo": None}

        institution = Institution(
            plaid_institution_id=body.institution_id,
            name=inst_data["name"],
            logo_url=inst_data.get("logo"),
        )
        db.add(institution)
        db.flush()  # get institution.id

    # ── Fetch and persist accounts ────────────────────────────────
    try:
        plaid_accounts = plaid_service.fetch_accounts(access_token)
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Failed to fetch accounts: {e}")

    linked = 0

    for acct in plaid_accounts:
        existing = (
            db.query(Account)
            .filter_by(plaid_account_id=acct["account_id"])
            .first()
        )
        if existing:
            # Update balances on re-link
            existing.current_balance = acct["current_balance"]
            existing.available_balance = acct["available_balance"]
            existing.plaid_access_token = access_token
            existing.last_synced = datetime.utcnow()
        else:
            db.add(
                Account(
                    institution_id=institution.id,
                    plaid_account_id=acct["account_id"],
                    plaid_access_token=access_token,
                    name=acct["name"],
                    official_name=acct["official_name"],
                    type=acct["type"],
                    subtype=acct["subtype"],
                    current_balance=acct["current_balance"],
                    available_balance=acct["available_balance"],
                    currency=acct["currency"],
                    last_synced=datetime.utcnow(),
                )
            )
            linked += 1

    # Track the item + sync cursor for this access token
    item = sync_service.get_or_create_item(
        db, access_token, item_id=token_data.get("item_id")
    )
    item.needs_relink = False

    try:
        db.commit()
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=500, detail=f"Database error: {e}")

    # ── Initial transaction sync (full history via empty cursor) ─────
    transactions_pending = False
    acct_id_map = {
        a.plaid_account_id: a.id
        for a in db.query(Account)
        .filter(Account.plaid_access_token == access_token)
        .all()
    }

    try:
        sync_service.sync_item_transactions(db, item, acct_id_map)
    except Exception as e:
        db.rollback()
        code = plaid_service.get_plaid_error_code(e)
        if code == "PRODUCT_NOT_READY":
            # Plaid is still preparing transactions — the next sync picks them up
            transactions_pending = True
            logger.info(
                "Transactions not ready yet for %s — deferring to next sync",
                institution.name,
            )
        else:
            logger.exception(
                "Initial transaction sync failed for %s", institution.name
            )

    # ── Sync investment holdings (best-effort) ─────────────────────────
    try:
        from app.services.investment_service import sync_investments

        sync_investments(access_token, acct_id_map, db)
    except Exception:
        db.rollback()
        logger.exception("Initial investment sync failed for %s", institution.name)

    # ── Take initial net worth snapshot ──────────────────────────────
    try:
        take_snapshot(db)
    except Exception:
        db.rollback()
        logger.exception("Initial net worth snapshot failed")

    return ExchangeTokenResponse(
        institution=institution.name,
        accounts_linked=linked,
        transactions_pending=transactions_pending,
    )


@router.post("/sync", response_model=SyncResponse)
def sync_accounts(db: Session = Depends(get_db)):
    """Sync latest balances and transactions for all linked accounts."""
    has_accounts = (
        db.query(Account)
        .filter(Account.plaid_access_token.isnot(None))
        .count()
    )
    if not has_accounts:
        raise HTTPException(status_code=404, detail="No linked accounts found")

    result = sync_service.run_full_sync(db)
    return SyncResponse(**result)


@router.get("/sync-status", response_model=SyncStatusResponse)
def sync_status(db: Session = Depends(get_db)):
    """Last sync time, in-flight flag, and items needing a re-link."""
    return SyncStatusResponse(**sync_service.get_sync_status(db))

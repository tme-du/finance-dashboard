from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session, joinedload

from app.core.database import get_db
from app.models.account import Account
from app.models.transaction import Transaction
from app.schemas.account import (
    AccountFlagsUpdate,
    AccountOut,
    AccountSummary,
    ManualAccountCreate,
    ManualAccountUpdate,
)

ASSET_TYPES = {"checking", "savings", "investment", "depository", "other"}
LIABILITY_TYPES = {"credit", "loan"}

router = APIRouter(prefix="/accounts", tags=["accounts"])


def _account_to_out(acct: Account) -> AccountOut:
    data = AccountOut.model_validate(acct).model_dump()
    if acct.institution:
        data["institution_name"] = acct.institution.name
    elif acct.source == "manual":
        data["institution_name"] = acct.official_name or "Manual Entry"
    return AccountOut(**data)


@router.get("", response_model=list[AccountOut])
def list_accounts(db: Session = Depends(get_db)):
    """List all accounts with current balances and institution name."""
    accounts = (
        db.query(Account)
        .options(joinedload(Account.institution))
        .order_by(Account.created_at.desc())
        .all()
    )
    return [_account_to_out(acct) for acct in accounts]


@router.get("/summary", response_model=AccountSummary)
def account_summary(db: Session = Depends(get_db)):
    """Return totals: assets, liabilities, net worth."""
    accounts = db.query(Account).all()

    total_assets = 0.0
    total_liabilities = 0.0

    for acct in accounts:
        balance = float(acct.current_balance or 0)
        if acct.type in ASSET_TYPES:
            total_assets += balance
        elif acct.type in LIABILITY_TYPES:
            total_liabilities += abs(balance)

    return AccountSummary(
        total_assets=round(total_assets, 2),
        total_liabilities=round(total_liabilities, 2),
        net_worth=round(total_assets - total_liabilities, 2),
        account_count=len(accounts),
    )


@router.post("/manual", response_model=AccountOut)
def create_manual_account(body: ManualAccountCreate, db: Session = Depends(get_db)):
    """Create a manually-tracked account (not connected via Plaid)."""
    now = datetime.utcnow()
    account = Account(
        name=body.name,
        type=body.type,
        subtype=body.subtype,
        current_balance=body.balance,
        available_balance=body.balance,
        currency="USD",
        source="manual",
        official_name=body.institution_name,
        notes=body.notes,
        interest_rate=body.interest_rate,
        min_payment=body.min_payment,
        last_updated=now,
        created_at=now,
    )
    db.add(account)
    db.commit()
    db.refresh(account)

    # Take a net worth snapshot after adding
    from app.services.networth_service import take_snapshot
    take_snapshot(db)

    data = AccountOut.model_validate(account).model_dump()
    data["institution_name"] = body.institution_name
    return AccountOut(**data)


@router.patch("/manual/{account_id}", response_model=AccountOut)
def update_manual_account(account_id: int, body: ManualAccountUpdate, db: Session = Depends(get_db)):
    """Update a manual account's balance or details."""
    account = db.query(Account).filter_by(id=account_id).first()
    if not account:
        raise HTTPException(status_code=404, detail="Account not found")
    if account.source != "manual":
        raise HTTPException(status_code=400, detail="Only manual accounts can be updated this way")

    if body.balance is not None:
        account.current_balance = body.balance
        account.available_balance = body.balance
    if body.name is not None:
        account.name = body.name
    if body.institution_name is not None:
        account.official_name = body.institution_name
    if body.interest_rate is not None:
        account.interest_rate = body.interest_rate
    if body.min_payment is not None:
        account.min_payment = body.min_payment
    if body.notes is not None:
        account.notes = body.notes

    account.last_updated = datetime.utcnow()
    db.commit()
    db.refresh(account)

    # Take a net worth snapshot after balance update
    from app.services.networth_service import take_snapshot
    take_snapshot(db)

    return _account_to_out(account)


@router.get("/{account_id}", response_model=AccountOut)
def get_account(account_id: int, db: Session = Depends(get_db)):
    """Return a single account with full detail."""
    account = (
        db.query(Account)
        .options(joinedload(Account.institution))
        .filter_by(id=account_id)
        .first()
    )
    if not account:
        raise HTTPException(status_code=404, detail="Account not found")
    return _account_to_out(account)


@router.patch("/{account_id}", response_model=AccountOut)
def update_account_flags(account_id: int, body: AccountFlagsUpdate, db: Session = Depends(get_db)):
    """Toggle account flags (e.g. is_business) on ANY account, Plaid or manual.

    Balance/detail edits stay manual-only via PATCH /accounts/manual/{id}.
    """
    account = (
        db.query(Account)
        .options(joinedload(Account.institution))
        .filter_by(id=account_id)
        .first()
    )
    if not account:
        raise HTTPException(status_code=404, detail="Account not found")

    if body.is_business is not None:
        account.is_business = body.is_business
        if not body.is_business:
            account.company_id = None
    if "company_id" in body.model_fields_set:
        account.company_id = (body.company_id or None)

    db.commit()
    db.refresh(account)
    return _account_to_out(account)


@router.delete("/{account_id}", status_code=204)
def delete_account(account_id: int, db: Session = Depends(get_db)):
    """Remove an account and all its transactions."""
    account = db.query(Account).filter_by(id=account_id).first()
    if not account:
        raise HTTPException(status_code=404, detail="Account not found")

    # Delete associated transactions first
    db.query(Transaction).filter_by(account_id=account_id).delete()
    db.delete(account)
    db.commit()

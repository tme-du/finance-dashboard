from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.models.account import Account
from app.models.investment_holding import InvestmentHolding
from app.services import investment_service

router = APIRouter(prefix="/investments", tags=["investments"])


@router.get("/holdings")
def get_holdings(db: Session = Depends(get_db)):
    """Return all investment holdings with gain/loss and portfolio weights."""
    return investment_service.get_holdings(db)


@router.get("/allocation")
def get_allocation(
    user_age: int = Query(default=28, ge=18, le=100),
    db: Session = Depends(get_db),
):
    """Return actual vs target asset allocation with drift detection."""
    return investment_service.get_allocation(db, user_age)


@router.get("/analysis")
def get_analysis(
    user_age: int = Query(default=28, ge=18, le=100),
    db: Session = Depends(get_db),
):
    """Return Claude-powered portfolio analysis."""
    return investment_service.analyze_portfolio(db, user_age)


@router.post("/sync")
def sync_investments(db: Session = Depends(get_db)):
    """Sync investment holdings from all linked Plaid accounts."""
    accounts = (
        db.query(Account)
        .filter(Account.plaid_access_token.isnot(None))
        .all()
    )

    if not accounts:
        raise HTTPException(status_code=404, detail="No linked accounts found")

    # Group by access token
    token_map: dict[str, dict[str, int]] = {}
    for acct in accounts:
        if acct.plaid_access_token not in token_map:
            token_map[acct.plaid_access_token] = {}
        if acct.plaid_account_id:
            token_map[acct.plaid_access_token][acct.plaid_account_id] = acct.id

    total_synced = 0
    for access_token, acct_id_map in token_map.items():
        total_synced += investment_service.sync_investments(access_token, acct_id_map, db)

    return {"holdings_synced": total_synced}

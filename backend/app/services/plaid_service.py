import json

import plaid
from plaid.api import plaid_api
from plaid.model.country_code import CountryCode
from plaid.model.item_public_token_exchange_request import (
    ItemPublicTokenExchangeRequest,
)
from plaid.model.institutions_get_by_id_request import InstitutionsGetByIdRequest
from plaid.model.link_token_create_request import LinkTokenCreateRequest
from plaid.model.link_token_create_request_user import LinkTokenCreateRequestUser
from plaid.model.products import Products
from plaid.model.accounts_get_request import AccountsGetRequest
from plaid.model.transactions_sync_request import TransactionsSyncRequest
from plaid.model.investments_holdings_get_request import InvestmentsHoldingsGetRequest

from app.core.config import settings


def _enum_to_str(val, default=None):
    """Convert a Plaid SDK enum to its string value."""
    if val is None:
        return default
    return val.value if hasattr(val, "value") else str(val)


def get_plaid_error_code(exc: Exception) -> str | None:
    """Extract the Plaid error_code (e.g. ITEM_LOGIN_REQUIRED) from an ApiException."""
    body = getattr(exc, "body", None)
    if not body:
        return None
    try:
        return json.loads(body).get("error_code")
    except (ValueError, AttributeError):
        return None


PLAID_ENV_URLS = {
    "sandbox": plaid.Environment.Sandbox,
    "production": plaid.Environment.Production,
}


def _get_client() -> plaid_api.PlaidApi:
    configuration = plaid.Configuration(
        host=PLAID_ENV_URLS.get(settings.PLAID_ENV, plaid.Environment.Sandbox),
        api_key={
            "clientId": settings.PLAID_CLIENT_ID,
            "secret": settings.PLAID_PRODUCTION_SECRET if settings.PLAID_ENV == "production" else settings.PLAID_SANDBOX_SECRET,
        },
    )
    api_client = plaid.ApiClient(configuration)
    return plaid_api.PlaidApi(api_client)


client = _get_client()


def create_link_token(user_id: str) -> str:
    """Generate a Plaid Link token for the frontend UI."""
    request = LinkTokenCreateRequest(
        user=LinkTokenCreateRequestUser(client_user_id=user_id),
        client_name="Mabaje Command Center",
        products=[Products("transactions")],
        # Optional so banks/cards without brokerage data (e.g. Amex) can still link
        optional_products=[Products("investments")],
        country_codes=[CountryCode("US")],
        language="en",
    )
    response = client.link_token_create(request)
    return response["link_token"]


def exchange_public_token(public_token: str) -> dict:
    """Exchange a public token for a persistent access token and item ID."""
    request = ItemPublicTokenExchangeRequest(public_token=public_token)
    response = client.item_public_token_exchange(request)
    return {
        "access_token": response["access_token"],
        "item_id": response["item_id"],
    }


def fetch_accounts(access_token: str) -> list[dict]:
    """Fetch all accounts associated with an access token."""
    request = AccountsGetRequest(access_token=access_token)
    response = client.accounts_get(request)
    return [
        {
            "account_id": a["account_id"],
            "name": a["name"],
            "official_name": a.get("official_name"),
            "type": _enum_to_str(a["type"]),
            "subtype": _enum_to_str(a.get("subtype")),
            "current_balance": a["balances"]["current"],
            "available_balance": a["balances"].get("available"),
            "currency": a["balances"].get("iso_currency_code", "USD"),
        }
        for a in response["accounts"]
    ]


def _extract_personal_finance_cat(t):
    pfc = t.get("personal_finance_category")
    if pfc:
        return pfc.get("detailed") or pfc.get("primary")
    return None


def _map_transaction(t) -> dict:
    return {
        "transaction_id": t["transaction_id"],
        "account_id": t["account_id"],
        "amount": t["amount"],
        "date": t["date"],
        "name": t["name"],
        "merchant_name": t.get("merchant_name"),
        "category": t["category"][0] if t.get("category") else None,
        "subcategory": t["category"][1]
        if t.get("category") and len(t["category"]) > 1
        else None,
        "personal_finance_category": _extract_personal_finance_cat(t),
        "pending": t["pending"],
        "pending_transaction_id": t.get("pending_transaction_id"),
    }


def sync_transactions(access_token: str, cursor: str = "") -> dict:
    """Fetch one page of transaction updates via /transactions/sync.

    Returns added/modified/removed transactions plus the next cursor.
    An empty cursor pulls the item's full history.
    """
    params = dict(access_token=access_token, count=500)
    if cursor:
        params["cursor"] = cursor
    request = TransactionsSyncRequest(**params)
    response = client.transactions_sync(request)

    return {
        "added": [_map_transaction(t) for t in response["added"]],
        "modified": [_map_transaction(t) for t in response["modified"]],
        "removed": [
            {"transaction_id": r["transaction_id"]} for r in response["removed"]
        ],
        "next_cursor": response["next_cursor"],
        "has_more": response["has_more"],
    }


def fetch_investment_holdings(access_token: str) -> dict:
    """Fetch investment holdings and securities for the given access token."""
    request = InvestmentsHoldingsGetRequest(access_token=access_token)
    response = client.investments_holdings_get(request)

    # Build a security lookup by security_id
    securities = {}
    for s in response.get("securities", []):
        securities[s["security_id"]] = {
            "security_id": s["security_id"],
            "ticker": s.get("ticker_symbol"),
            "name": s.get("name", "Unknown"),
            "type": _enum_to_str(s.get("type"), "other"),
        }

    holdings = []
    for h in response.get("holdings", []):
        sec = securities.get(h["security_id"], {})
        quantity = float(h.get("quantity", 0))
        price = float(h.get("institution_price", 0))
        value = float(h.get("institution_value", quantity * price))
        cost_basis = float(h["cost_basis"]) if h.get("cost_basis") is not None else None

        gain_loss = None
        gain_loss_pct = None
        if cost_basis is not None and cost_basis > 0:
            gain_loss = round(value - cost_basis, 2)
            gain_loss_pct = round((gain_loss / cost_basis) * 100, 2)

        holdings.append({
            "account_id": h["account_id"],
            "security_id": h["security_id"],
            "ticker": sec.get("ticker"),
            "name": sec.get("name", "Unknown"),
            "type": sec.get("type", "other"),
            "quantity": quantity,
            "price": price,
            "value": value,
            "cost_basis": cost_basis,
            "gain_loss": gain_loss,
            "gain_loss_pct": gain_loss_pct,
        })

    return {"holdings": holdings, "accounts": response.get("accounts", [])}


def fetch_institution(institution_id: str) -> dict:
    """Fetch institution details by Plaid institution ID."""
    request = InstitutionsGetByIdRequest(
        institution_id=institution_id,
        country_codes=[CountryCode("US")],
    )
    response = client.institutions_get_by_id(request)
    inst = response["institution"]
    return {
        "institution_id": inst["institution_id"],
        "name": inst["name"],
        "logo": inst.get("logo"),
    }

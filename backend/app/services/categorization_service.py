import re
from typing import Optional

from sqlalchemy.orm import Session

# ── Plaid personal_finance_category → our categories ─────────────────
PLAID_CATEGORY_MAP = {
    # Income
    "INCOME": "INCOME",
    "INCOME_WAGES": "INCOME",
    "INCOME_OTHER_INCOME": "INCOME",
    # Food
    "FOOD_AND_DRINK": "FOOD",
    "FOOD_AND_DRINK_RESTAURANTS": "FOOD",
    "FOOD_AND_DRINK_FAST_FOOD": "FOOD",
    "FOOD_AND_DRINK_COFFEE": "FOOD",
    "FOOD_AND_DRINK_GROCERIES": "FOOD",
    # Transport
    "TRANSPORTATION": "TRANSPORT",
    "TRANSPORTATION_GAS": "TRANSPORT",
    "TRANSPORTATION_PARKING": "TRANSPORT",
    "TRANSPORTATION_PUBLIC_TRANSIT": "TRANSPORT",
    "TRANSPORTATION_TAXIS": "TRANSPORT",
    "TRANSPORTATION_CAR_SERVICES": "TRANSPORT",
    # Shopping
    "GENERAL_MERCHANDISE": "SHOPPING",
    "GENERAL_MERCHANDISE_ONLINE_MARKETPLACES": "SHOPPING",
    "GENERAL_MERCHANDISE_DISCOUNT_STORES": "SHOPPING",
    "GENERAL_MERCHANDISE_CLOTHING_AND_ACCESSORIES": "SHOPPING",
    # Housing / Bills
    "RENT_AND_UTILITIES": "BILLS",
    "RENT_AND_UTILITIES_GAS_AND_ELECTRICITY": "BILLS",
    "RENT_AND_UTILITIES_INTERNET_AND_CABLE": "BILLS",
    "RENT_AND_UTILITIES_TELEPHONE": "BILLS",
    "RENT_AND_UTILITIES_WATER": "BILLS",
    "RENT_AND_UTILITIES_RENT": "HOUSING",
    # Entertainment
    "ENTERTAINMENT": "SHOPPING",
    "ENTERTAINMENT_SPORTING_EVENTS": "SHOPPING",
    "ENTERTAINMENT_CASINOS_AND_GAMBLING": "GAMBLING",
    "GAMBLING": "GAMBLING",
    # Health
    "MEDICAL": "HEALTH",
    "MEDICAL_PHARMACIES_AND_SUPPLEMENTS": "HEALTH",
    "MEDICAL_DOCTOR_VISITS": "HEALTH",
    "MEDICAL_HOSPITALS": "HEALTH",
    # Travel
    "TRAVEL": "TRAVEL",
    "TRAVEL_FLIGHTS": "TRAVEL",
    "TRAVEL_HOTELS_AND_MOTELS": "TRAVEL",
    "TRAVEL_CAR_RENTALS": "TRAVEL",
    # Subscriptions
    "SUBSCRIPTION": "SUBSCRIPTIONS",
    "ENTERTAINMENT_MUSIC_AND_AUDIO": "SUBSCRIPTIONS",
    "ENTERTAINMENT_STREAMING_SERVICES": "SUBSCRIPTIONS",
    "ENTERTAINMENT_VIDEO_GAMES": "SUBSCRIPTIONS",
    # Financial
    "BANK_FEES": "FEES",
    "BANK_FEES_OVERDRAFT": "FEES",
    "BANK_FEES_ATM_FEES": "FEES",
    # Card payments move money between the user's own accounts (the purchases
    # are already counted); other loan payments are real bills.
    "LOAN_PAYMENTS": "BILLS",
    "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT": "TRANSFER",
    "TRANSFER_IN": "TRANSFER",
    "TRANSFER_OUT": "TRANSFER",
    # Investment
    "INVESTMENTS": "INVESTMENT",
}

# Outgoing Plaid transfers that go to another person, not another own account.
# Money that moves through the user's accounts without being spent or earned:
# TRANSFER is between their own accounts, PEOPLE is money passed to/for other
# people (often on behalf of family). Excluded from all income/spending math.
NON_SPENDING_CATEGORIES = ("TRANSFER", "PEOPLE")


def is_spending_clause():
    """SQL filter keeping only real income/spending (no transfers or people)."""
    from sqlalchemy import func

    from app.models.transaction import Transaction

    return func.coalesce(Transaction.category, "").notin_(NON_SPENDING_CATEGORIES)


# Labelled PEOPLE unless the payee is one of the user's own accounts (TRANSFER).
PEOPLE_PLAID_CATEGORIES = {
    "TRANSFER_OUT_TRANSFER_OUT_FROM_APPS",  # Zelle, Cash App, Venmo, Apple Cash
    "TRANSFER_OUT_WIRE",  # TapTap Send etc.
}


def own_transfer_keywords(db: Optional[Session]) -> list[str]:
    if db is None:
        return []
    from app.models.own_transfer_keyword import OwnTransferKeyword

    return [k for (k,) in db.query(OwnTransferKeyword.keyword)]


def matches_own_keyword(name: str, keywords: list[str]) -> bool:
    text = name.lower()
    return any(re.search(rf"\b{re.escape(k.lower())}\b", text) for k in keywords)


def is_bare_own_name(name: str, plaid_category: Optional[str], keywords: list[str]) -> bool:
    """Uncategorized deposits named exactly like an own account ("ELISHA
    MABAJE") are the user moving their own money in, not income."""
    if (plaid_category or "").upper() != "OTHER_OTHER":
        return False
    return " ".join(name.lower().split()) in keywords

# ── Keyword rules (fallback) ────────────────────────────────────────
CATEGORY_RULES = [
    # Income
    (["payroll", "direct deposit", "salary", "wage"], "INCOME"),
    # Housing
    (["rent", "mortgage"], "HOUSING"),
    # Food
    (["restaurant", "cafe", "coffee", "starbucks", "mcdonald", "chipotle", "doordash",
      "ubereats", "grubhub", "whole foods", "trader joe", "kroger", "grocery", "food"], "FOOD"),
    # Transport
    (["uber", "lyft", "taxi", "parking", "gas station", "shell", "chevron", "exxon",
      "transit", "metro", "auto", "car wash"], "TRANSPORT"),
    # Shopping
    (["amazon", "target", "walmart", "costco", "bestbuy", "shop", "store", "merchandise"], "SHOPPING"),
    # Subscriptions
    (["netflix", "spotify", "hulu", "disney", "apple", "google", "microsoft",
      "subscription", "software", "saas"], "SUBSCRIPTIONS"),
    # Health
    (["pharmacy", "cvs", "walgreen", "doctor", "medical", "dental", "hospital",
      "gym", "fitness", "health"], "HEALTH"),
    # Travel
    (["airline", "delta", "united", "southwest", "hotel", "marriott", "hilton",
      "airbnb", "vrbo", "travel", "expedia"], "TRAVEL"),
    # Investment
    (["fidelity", "vanguard", "schwab", "robinhood", "coinbase", "brokerage",
      "investment", "etf", "dividend"], "INVESTMENT"),
    # Transfer
    (["transfer", "zelle", "venmo", "cashapp", "paypal", "payment"], "TRANSFER"),
    # Bills
    (["utility", "utilities", "electric", "electricity", "water", "gas",
      "power", "sewage", "trash", "waste", "verizon", "att", "t-mobile",
      "sprint", "xfinity", "comcast", "spectrum", "insurance", "geico",
      "progressive", "allstate", "statefarm", "phone bill", "cell",
      "internet", "cable", "bill payment", "bill pay"], "BILLS"),
    # Gambling
    (["prizepicks", "draftkings", "fanduel", "betmgm", "caesars",
      "pointsbet", "barstool", "bet365", "bovada", "betonline",
      "wynnbet", "betrivers", "unibet", "superbook", "fanatics betting",
      "espnbet", "hardrock bet", "sportsbetting", "sportsbook",
      "casino", "poker", "lottery", "powerball", "mega millions",
      "scratch ticket", "horse racing", "parlay", "futures bet"], "GAMBLING"),
    # Fees
    (["fee", "interest charge", "late payment", "penalty", "overdraft"], "FEES"),
]


def _categorize_by_keywords(name: str, plaid_category: Optional[str] = None) -> str:
    """Categorize using keyword matching against name and legacy Plaid category."""
    search_text = f"{name.lower()} {(plaid_category or '').lower()}"
    for keywords, category in CATEGORY_RULES:
        if any(kw in search_text for kw in keywords):
            return category
    return "OTHER"


def _categorize_by_plaid(plaid_personal_finance_cat: str) -> Optional[str]:
    """Map Plaid personal_finance_category to our category."""
    upper = plaid_personal_finance_cat.upper()
    # Try exact match
    mapped = PLAID_CATEGORY_MAP.get(upper)
    if mapped:
        return mapped
    # Try progressively shorter underscore-prefixes (longest first) so
    # multi-word primaries like FOOD_AND_DRINK still match
    parts = upper.split("_")
    for i in range(len(parts) - 1, 0, -1):
        mapped = PLAID_CATEGORY_MAP.get("_".join(parts[:i]))
        if mapped:
            return mapped
    return None


def categorize_transaction(
    name: str,
    plaid_category: Optional[str] = None,
    merchant_name: Optional[str] = None,
    db: Optional[Session] = None,
    own_keywords: Optional[list[str]] = None,
) -> str:
    """
    Categorization priority:
    1. Merchant memory (user manual overrides)
    2. Person-to-person transfers (own account vs. other people)
    3. Plaid personal_finance_category
    4. Keyword matching
    5. OTHER

    own_keywords: pass a preloaded list when categorizing in bulk.
    """
    # 1. Check merchant memory
    if db and merchant_name:
        from app.models.merchant_category_memory import MerchantCategoryMemory
        memory = (
            db.query(MerchantCategoryMemory)
            .filter(MerchantCategoryMemory.merchant_name == merchant_name.lower().strip())
            .first()
        )
        if memory:
            return memory.category

    # 2. Person-to-person payments: own account → TRANSFER, anyone else → PEOPLE
    if plaid_category and plaid_category.upper() in PEOPLE_PLAID_CATEGORIES:
        if own_keywords is None:
            own_keywords = own_transfer_keywords(db)
        return "TRANSFER" if matches_own_keyword(name, own_keywords) else "PEOPLE"
    if plaid_category and plaid_category.upper() == "OTHER_OTHER":
        if own_keywords is None:
            own_keywords = own_transfer_keywords(db)
        if is_bare_own_name(name, plaid_category, own_keywords):
            return "TRANSFER"

    # 3. Use Plaid's personal_finance_category
    if plaid_category:
        mapped = _categorize_by_plaid(plaid_category)
        if mapped:
            return mapped

    # 4. Keyword matching
    return _categorize_by_keywords(name, plaid_category)


def recategorize_people_transfers(db: Session) -> int:
    """Re-run the own-account check over person-to-person transfers after the
    user's own-account keywords change. Returns rows updated."""
    from app.models.transaction import Transaction

    keywords = own_transfer_keywords(db)
    rows = (
        db.query(Transaction)
        .filter(
            Transaction.plaid_category.in_(PEOPLE_PLAID_CATEGORIES | {"OTHER_OTHER"}),
            Transaction.manually_categorized.isnot(True),
        )
        .all()
    )
    updated = 0
    for tx in rows:
        new_cat = categorize_transaction(
            tx.name, plaid_category=tx.plaid_category, merchant_name=tx.merchant_name,
            db=db, own_keywords=keywords,
        )
        if tx.category != new_cat:
            tx.category = new_cat
            updated += 1
    db.commit()
    return updated

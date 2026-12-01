from sqlalchemy import inspect, text

from app.core.database import Base, engine
from app.models import *  # noqa: F401, F403 — ensure all models are registered


def _migrate_plaid_category() -> None:
    """Add plaid_category column to transactions table if missing."""
    inspector = inspect(engine)
    if "transactions" in inspector.get_table_names():
        columns = [c["name"] for c in inspector.get_columns("transactions")]
        if "plaid_category" not in columns:
            with engine.begin() as conn:
                conn.execute(text("ALTER TABLE transactions ADD COLUMN plaid_category VARCHAR(255)"))


def _migrate_is_business() -> None:
    """Add is_business column to accounts table if missing.

    Must run BEFORE _migrate_manual_accounts: its table rebuild copies an
    explicit column list that includes is_business.
    """
    inspector = inspect(engine)
    if "accounts" in inspector.get_table_names():
        columns = [c["name"] for c in inspector.get_columns("accounts")]
        if "is_business" not in columns:
            with engine.begin() as conn:
                conn.execute(text(
                    "ALTER TABLE accounts ADD COLUMN is_business BOOLEAN NOT NULL DEFAULT 0"
                ))


def _migrate_manual_accounts() -> None:
    """Add manual account columns and make plaid-specific columns nullable."""
    inspector = inspect(engine)
    if "accounts" not in inspector.get_table_names():
        return

    columns = [c["name"] for c in inspector.get_columns("accounts")]

    with engine.begin() as conn:
        # Add new columns if missing
        if "source" not in columns:
            conn.execute(text("ALTER TABLE accounts ADD COLUMN source VARCHAR(20) DEFAULT 'plaid'"))
        if "last_updated" not in columns:
            conn.execute(text("ALTER TABLE accounts ADD COLUMN last_updated DATETIME"))
        if "notes" not in columns:
            conn.execute(text("ALTER TABLE accounts ADD COLUMN notes VARCHAR(500)"))
        if "interest_rate" not in columns:
            conn.execute(text("ALTER TABLE accounts ADD COLUMN interest_rate NUMERIC(6,3)"))
        if "min_payment" not in columns:
            conn.execute(text("ALTER TABLE accounts ADD COLUMN min_payment NUMERIC(10,2)"))

    # SQLite doesn't support ALTER COLUMN — rebuild table to make plaid columns nullable
    col_info = {c["name"]: c for c in inspector.get_columns("accounts")}
    inst_col = col_info.get("institution_id", {})
    if inst_col.get("nullable") is False:
        with engine.begin() as conn:
            conn.execute(text("""
                CREATE TABLE accounts_new (
                    id INTEGER PRIMARY KEY,
                    institution_id INTEGER REFERENCES institutions(id),
                    plaid_account_id VARCHAR(100) UNIQUE,
                    plaid_access_token VARCHAR(255),
                    name VARCHAR(255) NOT NULL,
                    official_name VARCHAR(255),
                    type VARCHAR(50) NOT NULL,
                    subtype VARCHAR(50),
                    current_balance NUMERIC(12,2),
                    available_balance NUMERIC(12,2),
                    currency VARCHAR(10) DEFAULT 'USD',
                    last_synced DATETIME,
                    created_at DATETIME NOT NULL,
                    source VARCHAR(20) DEFAULT 'plaid',
                    last_updated DATETIME,
                    notes VARCHAR(500),
                    interest_rate NUMERIC(6,3),
                    min_payment NUMERIC(10,2),
                    is_business BOOLEAN NOT NULL DEFAULT 0
                )
            """))
            conn.execute(text("""
                INSERT INTO accounts_new
                SELECT id, institution_id, plaid_account_id, plaid_access_token,
                       name, official_name, type, subtype, current_balance,
                       available_balance, currency, last_synced, created_at,
                       source, last_updated, notes, interest_rate, min_payment,
                       is_business
                FROM accounts
            """))
            conn.execute(text("DROP TABLE accounts"))
            conn.execute(text("ALTER TABLE accounts_new RENAME TO accounts"))
            conn.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS ix_accounts_plaid_account_id ON accounts(plaid_account_id)"))


def _migrate_manually_categorized() -> None:
    """Add manually_categorized column to transactions table if missing."""
    inspector = inspect(engine)
    if "transactions" in inspector.get_table_names():
        columns = [c["name"] for c in inspector.get_columns("transactions")]
        if "manually_categorized" not in columns:
            with engine.begin() as conn:
                conn.execute(text("ALTER TABLE transactions ADD COLUMN manually_categorized BOOLEAN DEFAULT 0"))


def _cleanup_stale_pending_transactions() -> None:
    """Delete pending transactions older than 10 days.

    Plaid pendings never live that long — the legacy /transactions/get sync
    left stale pending rows behind that /transactions/sync now prevents.
    """
    inspector = inspect(engine)
    if "transactions" in inspector.get_table_names():
        with engine.begin() as conn:
            conn.execute(text(
                "DELETE FROM transactions "
                "WHERE pending = 1 AND date < date('now', '-10 days')"
            ))


def _migrate_digests_unique_week() -> None:
    """Dedupe digests (keep highest id per week_label) and enforce uniqueness."""
    inspector = inspect(engine)
    if "digests" not in inspector.get_table_names():
        return

    indexes = inspector.get_indexes("digests")
    has_unique = any(
        ix["name"] == "ix_digests_week_label" and ix.get("unique")
        for ix in indexes
    )
    if has_unique:
        return

    with engine.begin() as conn:
        conn.execute(text(
            "DELETE FROM digests "
            "WHERE id NOT IN (SELECT MAX(id) FROM digests GROUP BY week_label)"
        ))
        conn.execute(text("DROP INDEX IF EXISTS ix_digests_week_label"))
        conn.execute(text(
            "CREATE UNIQUE INDEX ix_digests_week_label ON digests (week_label)"
        ))


def _migrate_goal_linked_account() -> None:
    """Add linked_account_id column to goals table if missing (self-tracking goals)."""
    inspector = inspect(engine)
    if "goals" in inspector.get_table_names():
        columns = [c["name"] for c in inspector.get_columns("goals")]
        if "linked_account_id" not in columns:
            with engine.begin() as conn:
                conn.execute(text("ALTER TABLE goals ADD COLUMN linked_account_id INTEGER"))


def _migrate_account_company() -> None:
    """Add company_id column to accounts table if missing (per-LLC P&L).

    Runs AFTER _migrate_manual_accounts: that function's legacy table rebuild
    copies an explicit column list that does not include company_id.
    """
    inspector = inspect(engine)
    if "accounts" in inspector.get_table_names():
        columns = [c["name"] for c in inspector.get_columns("accounts")]
        if "company_id" not in columns:
            with engine.begin() as conn:
                conn.execute(text("ALTER TABLE accounts ADD COLUMN company_id VARCHAR(60)"))


def init_db() -> None:
    """Create all tables in the database."""
    Base.metadata.create_all(bind=engine)
    _migrate_plaid_category()
    _migrate_is_business()  # before _migrate_manual_accounts — its rebuild copies is_business
    _migrate_manual_accounts()
    _migrate_manually_categorized()
    _cleanup_stale_pending_transactions()
    _migrate_digests_unique_week()
    _migrate_goal_linked_account()
    _migrate_account_company()  # after _migrate_manual_accounts — see docstring


if __name__ == "__main__":
    init_db()
    print("Database tables created successfully.")

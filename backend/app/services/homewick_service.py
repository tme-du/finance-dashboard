import datetime as _dt
import logging
import os
import time
from threading import Lock

import psycopg2

logger = logging.getLogger(__name__)

_cache: dict = {}
_cache_lock = Lock()
CACHE_TTL = 120  # seconds — Homewick numbers move slowly, spare the prod DB

# Sentinel distinguishing "cache miss" from cached falsy values
_CACHE_MISS = object()

# 1099-NEC reporting threshold, in cents: $2,000 for payments made in tax years
# beginning after 2025 (was $600); may be inflation-adjusted from 2027. Source:
# IRS Instructions for Forms 1099-MISC and 1099-NEC.
NEEDS_1099_THRESHOLD_CENTS = 200000


def _cached(key: str, ttl: int = CACHE_TTL):
    with _cache_lock:
        if key in _cache:
            val, ts = _cache[key]
            if time.time() - ts < ttl:
                return val
    return _CACHE_MISS


def _set_cache(key: str, val):
    with _cache_lock:
        _cache[key] = (val, time.time())


def _get_conn():
    """Open a read-only connection to the Homewick production Postgres.

    Connects per call — traffic here is one dashboard user behind a
    120-second cache, so a pool would be idle machinery.
    """
    dsn = os.getenv("HOMEWICK_DATABASE_URL", "")
    if not dsn:
        raise RuntimeError("HOMEWICK_DATABASE_URL not set in environment")
    conn = psycopg2.connect(dsn, connect_timeout=8)
    # Hard guarantee: this dashboard never writes to the business DB
    conn.set_session(readonly=True, autocommit=True)
    return conn


def _unavailable(exc: Exception) -> dict:
    """Uniform failure payload — never leaks the DSN, never raises a 500."""
    # Log only the exception class: psycopg2 messages can echo host details
    logger.error("Homewick DB unavailable: %s", exc.__class__.__name__)
    if isinstance(exc, RuntimeError):
        reason = str(exc)
    elif isinstance(exc, psycopg2.OperationalError):
        reason = "Could not reach the Homewick database"
    else:
        reason = "Homewick database query failed"
    return {"available": False, "error": reason}


def _month_labels(count: int = 6) -> list[str]:
    """Last N calendar months including the current one, as YYYY-MM."""
    today = _dt.date.today()
    labels = []
    year, month = today.year, today.month
    for _ in range(count):
        labels.append(f"{year:04d}-{month:02d}")
        month -= 1
        if month == 0:
            year, month = year - 1, 12
    return list(reversed(labels))


def get_business_summary() -> dict:
    """MRR, membership counts, and revenue history from the Homewick DB."""
    cached = _cached("summary")
    if cached is not _CACHE_MISS:
        return cached

    today = _dt.date.today()
    months = _month_labels(6)
    window_start = _dt.date(
        int(months[0][:4]), int(months[0][5:]), 1
    )
    year_start = _dt.date(today.year, 1, 1)

    try:
        conn = _get_conn()
        try:
            with conn.cursor() as cur:
                # MRR + member counts in one pass over subscriptions
                cur.execute(
                    """
                    SELECT
                        COALESCE(SUM(
                            CASE WHEN status = 'active'
                                 THEN monthly_amount_cents + COALESCE(pet_surcharge_cents, 0)
                                 ELSE 0 END
                        ), 0),
                        COUNT(*) FILTER (WHERE status = 'active'),
                        COUNT(*) FILTER (WHERE status = 'paused'),
                        COUNT(*) FILTER (WHERE status = 'pending_cancellation'),
                        COUNT(*) FILTER (WHERE status = 'canceled'),
                        COUNT(*) FILTER (WHERE started_on >= date_trunc('month', CURRENT_DATE))
                    FROM subscriptions
                    """
                )
                (mrr, active, paused, pending_cancel, canceled, new_this_month) = cur.fetchone()

                # Membership revenue by month of period_start
                cur.execute(
                    """
                    SELECT to_char(date_trunc('month', period_start), 'YYYY-MM'),
                           COALESCE(SUM(amount_cents), 0)
                      FROM subscription_periods
                     WHERE period_start >= %s
                     GROUP BY 1
                    """,
                    (window_start,),
                )
                membership_by_month = dict(cur.fetchall())

                # One-off revenue by month of completion
                cur.execute(
                    """
                    SELECT to_char(date_trunc('month', completed_at), 'YYYY-MM'),
                           COALESCE(SUM(
                               base_amount_cents
                               + COALESCE(pet_surcharge_cents, 0)
                               + COALESCE(addons_amount_cents, 0)
                           ), 0)
                      FROM visits
                     WHERE origin = 'one_off'
                       AND status = 'completed'
                       AND completed_at >= %s
                     GROUP BY 1
                    """,
                    (window_start,),
                )
                one_off_by_month = dict(cur.fetchall())

                # YTD revenue from the same two sources
                cur.execute(
                    "SELECT COALESCE(SUM(amount_cents), 0) FROM subscription_periods "
                    "WHERE period_start >= %s",
                    (year_start,),
                )
                ytd_membership = cur.fetchone()[0]
                cur.execute(
                    """
                    SELECT COALESCE(SUM(
                               base_amount_cents
                               + COALESCE(pet_surcharge_cents, 0)
                               + COALESCE(addons_amount_cents, 0)
                           ), 0)
                      FROM visits
                     WHERE origin = 'one_off'
                       AND status = 'completed'
                       AND completed_at >= %s
                    """,
                    (year_start,),
                )
                ytd_one_off = cur.fetchone()[0]
        finally:
            conn.close()
    except Exception as e:
        return _unavailable(e)

    result = {
        "available": True,
        "mrr_cents": int(mrr),
        "active_members": int(active),
        "paused_members": int(paused),
        "pending_cancellation": int(pending_cancel),
        "canceled_members": int(canceled),
        "new_members_this_month": int(new_this_month),
        "ytd_revenue_cents": int(ytd_membership) + int(ytd_one_off),
        "revenue_by_month": [
            {
                "month": m,
                "membership_cents": int(membership_by_month.get(m, 0)),
                "one_off_cents": int(one_off_by_month.get(m, 0)),
            }
            for m in months
        ],
        "as_of": _dt.datetime.now(_dt.timezone.utc).isoformat(),
    }
    _set_cache("summary", result)
    return result


def get_contractors() -> dict:
    """Per-cleaner YTD pay, unpaid balance, and 1099 flags.

    Pay is recorded in two places (mirrors src/lib/crew-pay.ts in the
    Homewick app): visit_cleaners.pay_cents is the crew model and the
    canonical table going forward, while visits.cleaner_pay_cents is the
    legacy single-cleaner column. Migration 0017 copied legacy rows into
    visit_cleaners, so a visit can carry the same pay in both places —
    legacy rows only count when no matching visit_cleaners row exists.
    """
    cached = _cached("contractors")
    if cached is not _CACHE_MISS:
        return cached

    year_start = _dt.date(_dt.date.today().year, 1, 1)

    try:
        conn = _get_conn()
        try:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    WITH pay_rows AS (
                        SELECT vc.cleaner_id, vc.pay_cents, vc.paid_at
                          FROM visit_cleaners vc
                        UNION ALL
                        SELECT v.assigned_cleaner_id, v.cleaner_pay_cents, v.cleaner_paid_at
                          FROM visits v
                         WHERE v.assigned_cleaner_id IS NOT NULL
                           AND NOT EXISTS (
                               SELECT 1 FROM visit_cleaners vc
                                WHERE vc.visit_id = v.id
                                  AND vc.cleaner_id = v.assigned_cleaner_id
                           )
                    )
                    SELECT c.id::text,
                           c.first_name,
                           c.last_name,
                           c.is_active,
                           c.hired_on,
                           c.pay_percent_bp,
                           COALESCE(SUM(p.pay_cents)
                               FILTER (WHERE p.paid_at >= %s), 0) AS ytd_paid_cents,
                           COALESCE(SUM(p.pay_cents)
                               FILTER (WHERE p.paid_at IS NULL), 0) AS unpaid_cents,
                           MAX(p.paid_at) AS last_paid_at
                      FROM cleaners c
                      LEFT JOIN pay_rows p ON p.cleaner_id = c.id
                     GROUP BY c.id, c.first_name, c.last_name, c.is_active,
                              c.hired_on, c.pay_percent_bp
                     ORDER BY c.is_active DESC, c.first_name, c.last_name
                    """,
                    (year_start,),
                )
                rows = cur.fetchall()
        finally:
            conn.close()
    except Exception as e:
        return _unavailable(e)

    contractors = []
    for (cid, first, last, is_active, hired_on, pay_bp, ytd_paid, unpaid, last_paid) in rows:
        ytd_paid = int(ytd_paid)
        unpaid = int(unpaid)
        # Inactive cleaners only matter here if money moved (or is owed) this year
        if not is_active and ytd_paid == 0 and unpaid == 0:
            continue
        contractors.append({
            "id": cid,
            "name": f"{first} {last}".strip(),
            "is_active": bool(is_active),
            "hired_on": hired_on.isoformat() if hired_on else None,
            "pay_percent": (pay_bp / 100) if pay_bp is not None else None,
            "ytd_paid_cents": ytd_paid,
            "unpaid_cents": unpaid,
            "last_paid_at": last_paid.isoformat() if last_paid else None,
            "needs_1099": ytd_paid >= NEEDS_1099_THRESHOLD_CENTS,
        })

    result = {
        "available": True,
        "contractors": contractors,
        "total_ytd_paid_cents": sum(c["ytd_paid_cents"] for c in contractors),
        "count_needing_1099": sum(1 for c in contractors if c["needs_1099"]),
        "as_of": _dt.datetime.now(_dt.timezone.utc).isoformat(),
    }
    _set_cache("contractors", result)
    return result

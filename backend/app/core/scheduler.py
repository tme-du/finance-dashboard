import datetime as _dt
import json
import logging
from zoneinfo import ZoneInfo

from apscheduler.schedulers.asyncio import AsyncIOScheduler
from apscheduler.triggers.cron import CronTrigger
from sqlalchemy.exc import IntegrityError

from app.core.database import SessionLocal
from app.services.networth_service import take_snapshot

logger = logging.getLogger(__name__)

# Jobs below are plain (non-async) functions on purpose: AsyncIOScheduler runs
# them via run_in_executor in a thread pool, so their blocking Plaid/Anthropic/
# SQLite calls don't freeze the event loop.

scheduler = AsyncIOScheduler()
last_run: _dt.datetime | None = None

CENTRAL_TZ = ZoneInfo("America/Chicago")


def daily_plaid_sync_job():
    """Sync balances + transactions for all linked accounts (runs daily at 9am CT)."""
    from app.services.sync_service import run_full_sync

    logger.info("Running daily Plaid sync (balances + transactions)...")
    db = SessionLocal()
    try:
        result = run_full_sync(db)
        logger.info(
            "Plaid sync complete: %s accounts updated, %s added, %s modified, %s removed",
            result["accounts_updated"],
            result["transactions_added"],
            result["transactions_modified"],
            result["transactions_removed"],
        )
        if result["errors"]:
            logger.warning("Plaid sync errors: %s", result["errors"])
    except Exception as e:
        logger.error(f"Daily Plaid sync failed: {e}")
    finally:
        db.close()


def daily_snapshot_job():
    global last_run
    logger.info("Running daily net worth snapshot...")
    db = SessionLocal()
    try:
        result = take_snapshot(db)
        last_run = _dt.datetime.now()
        logger.info(f"Snapshot taken: net_worth=${result.net_worth}")
    except Exception as e:
        logger.error(f"Daily snapshot failed: {e}")
    finally:
        db.close()


def generate_weekly_digest_job():
    """Generate and cache the weekly digest every Monday at 8am."""
    from app.core.config import settings
    if not settings.ANTHROPIC_API_KEY:
        logger.warning("Skipping weekly digest — ANTHROPIC_API_KEY not configured")
        return

    logger.info("Generating weekly digest...")
    db = SessionLocal()
    try:
        from app.services.ai_service import generate_weekly_digest
        from app.models.digest import Digest

        today = _dt.date.today()
        monday = today - _dt.timedelta(days=today.weekday())
        sunday = monday + _dt.timedelta(days=6)
        week_label = f"Week of {monday.strftime('%b %d')} - {sunday.strftime('%b %d, %Y')}"

        existing = db.query(Digest).filter(Digest.week_label == week_label).first()
        if existing:
            logger.info(f"Digest already exists for {week_label}, skipping")
            return

        sections = generate_weekly_digest(db)
        now = _dt.datetime.now(_dt.timezone.utc)

        digest = Digest(
            week_label=week_label,
            content_json=json.dumps(sections),
            generated_at=now,
        )
        db.add(digest)
        try:
            db.commit()
        except IntegrityError:
            # Another writer created this week's digest concurrently
            db.rollback()
            logger.info(f"Digest already exists for {week_label}, skipping")
            return
        logger.info(f"Weekly digest generated: {week_label}")

        # Prune old digests — keep last 12 weeks
        all_digests = db.query(Digest).order_by(Digest.generated_at.desc()).all()
        if len(all_digests) > 12:
            for old in all_digests[12:]:
                db.delete(old)
            db.commit()
            logger.info(f"Pruned {len(all_digests) - 12} old digests")

    except Exception as e:
        logger.error(f"Weekly digest generation failed: {e}")
    finally:
        db.close()


def generate_monthly_review_job():
    """Generate the previous month's spending review on the 1st at 8am CT (idempotent)."""
    from app.core.config import settings
    if not settings.ANTHROPIC_API_KEY:
        logger.warning("Skipping monthly review — ANTHROPIC_API_KEY not configured")
        return

    logger.info("Generating monthly spending review...")
    db = SessionLocal()
    try:
        from app.models.monthly_review import MonthlyReview
        from app.services.ai_service import generate_monthly_review, previous_month_label

        month_label = previous_month_label()

        existing = db.query(MonthlyReview).filter(MonthlyReview.month_label == month_label).first()
        if existing:
            logger.info(f"Monthly review already exists for {month_label}, skipping")
            return

        month_label, content = generate_monthly_review(db)

        review = MonthlyReview(
            month_label=month_label,
            content_json=json.dumps(content),
            created_at=_dt.datetime.now(_dt.timezone.utc),
        )
        db.add(review)
        try:
            db.commit()
        except IntegrityError:
            # Another writer created this month's review concurrently
            db.rollback()
            logger.info(f"Monthly review already exists for {month_label}, skipping")
            return
        logger.info(f"Monthly review generated: {month_label}")

    except Exception as e:
        logger.error(f"Monthly review generation failed: {e}")
    finally:
        db.close()


def start_scheduler():
    # Daily Plaid sync — 9am Central
    scheduler.add_job(
        daily_plaid_sync_job,
        CronTrigger(hour=9, minute=0, timezone=CENTRAL_TZ),
        id="daily_plaid_sync",
        replace_existing=True,
    )
    # Daily net worth snapshot — midnight Central
    scheduler.add_job(
        daily_snapshot_job,
        CronTrigger(hour=0, minute=0, timezone=CENTRAL_TZ),
        id="daily_snapshot",
        replace_existing=True,
    )
    # Weekly digest — Monday 8am Central
    scheduler.add_job(
        generate_weekly_digest_job,
        CronTrigger(day_of_week="mon", hour=8, minute=0, timezone=CENTRAL_TZ),
        id="weekly_digest",
        replace_existing=True,
    )
    # Monthly spending review — 1st of every month, 8am Central
    scheduler.add_job(
        generate_monthly_review_job,
        CronTrigger(day=1, hour=8, minute=0, timezone=CENTRAL_TZ),
        id="monthly_review",
        replace_existing=True,
    )
    scheduler.start()
    logger.info(
        "Scheduler started — Plaid sync daily 9am CT, "
        "net worth snapshot midnight CT, weekly digest Monday 8am CT, "
        "monthly review 1st of month 8am CT"
    )


def stop_scheduler():
    scheduler.shutdown()

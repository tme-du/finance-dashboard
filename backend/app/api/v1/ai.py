import datetime as _dt
import json
import logging
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.database import get_db
from app.models.advisor_message import AdvisorMessage
from app.models.digest import Digest
from app.models.monthly_review import MonthlyReview
from app.services.ai_service import (
    generate_insights,
    chat_with_tools,
    insight_chat,
    scenario_analysis,
    tax_insights,
    generate_weekly_digest,
    generate_monthly_review,
    previous_month_label,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/ai", tags=["ai"])


# ── Schemas ──────────────────────────────────────────────────────────

class KeyNumber(BaseModel):
    label: str
    value: str
    type: str  # positive | negative | neutral


class InsightAction(BaseModel):
    """One-click fix attached to an insight — whitelisted advisor tool call."""
    tool: str
    params: dict = {}
    label: str


class InsightItem(BaseModel):
    id: str = "insight"
    tag: str = "INFO"
    priority: str = "MEDIUM"
    title: str
    subtitle: str = ""
    detail: str = ""
    key_numbers: list[KeyNumber] = []
    opening_message: str = ""
    action: Optional[InsightAction] = None


class InsightsResponse(BaseModel):
    insights: list[InsightItem]
    generated_at: str


class ChatRequest(BaseModel):
    message: str
    history: list[dict] = []


class InsightChatRequest(BaseModel):
    insight_id: str
    insight_title: str
    insight_detail: str
    message: str
    history: list[dict] = []


class ChatResponse(BaseModel):
    response: str
    tokens_used: int


class ChatAction(BaseModel):
    tool: str
    summary: str
    status: str  # done | error | needs_confirmation
    detail: Optional[str] = None
    read: bool = False


class ChatActionResponse(BaseModel):
    # "response" is kept for the existing frontend (reads data.response);
    # "reply" + "actions" are the additive agentic fields.
    response: str
    reply: str
    actions: list[ChatAction] = []
    tokens_used: int


class ScenarioRequest(BaseModel):
    scenario: str
    time_horizons: list[int] = [1, 5, 10]


# ── Endpoints ────────────────────────────────────────────────────────

@router.post("/insights", response_model=InsightsResponse)
def get_insights(db: Session = Depends(get_db)):
    if not settings.ANTHROPIC_API_KEY:
        raise HTTPException(
            status_code=503,
            detail="AI features unavailable — ANTHROPIC_API_KEY not configured.",
        )

    try:
        insights = generate_insights(db)
    except Exception as e:
        logger.exception("Failed to generate insights")
        raise HTTPException(status_code=500, detail="Failed to generate insights.")

    items = []
    for i in insights:
        try:
            items.append(InsightItem(**i))
        except Exception:
            logger.warning("Skipping invalid insight item: %r", i)

    return InsightsResponse(
        insights=items,
        generated_at=_dt.datetime.now(_dt.timezone.utc).isoformat(),
    )


class ApplyInsightActionRequest(BaseModel):
    tool: str
    params: dict = {}


@router.post("/insights/apply", response_model=ChatAction)
def apply_insight_action(body: ApplyInsightActionRequest, db: Session = Depends(get_db)):
    """Execute a one-click insight action through the advisor tool executor.

    Only the non-destructive INSIGHT_ACTION_TOOLS whitelist is allowed here —
    anything else is rejected before execution."""
    from app.services import advisor_tools

    tool = (body.tool or "").strip()
    if tool not in advisor_tools.INSIGHT_ACTION_TOOLS:
        known = {t["name"] for t in advisor_tools.TOOLS}
        if tool in known:
            raise HTTPException(
                status_code=403,
                detail=f"Tool '{tool}' is not allowed as an insight action.",
            )
        raise HTTPException(status_code=400, detail=f"Unknown tool '{tool}'.")

    logger.info("Applying insight action: %s %s", tool, body.params)
    _result, action = advisor_tools.execute_tool(db, tool, body.params or {})
    return ChatAction(**action)


@router.post("/chat", response_model=ChatActionResponse)
def chat_endpoint(body: ChatRequest, db: Session = Depends(get_db)):
    if not settings.ANTHROPIC_API_KEY:
        raise HTTPException(
            status_code=503,
            detail="AI features unavailable — ANTHROPIC_API_KEY not configured.",
        )

    if not body.message.strip():
        raise HTTPException(status_code=400, detail="Message cannot be empty.")

    try:
        reply, actions, tokens = chat_with_tools(body.message, body.history, db)
    except Exception as e:
        logger.exception("Failed to get chat response")
        raise HTTPException(status_code=500, detail="Failed to get AI response.")

    # Persist the exchange so the conversation survives reloads/devices.
    db.add(AdvisorMessage(role="user", text=body.message))
    db.add(
        AdvisorMessage(
            role="assistant",
            text=reply,
            actions_json=json.dumps(actions) if actions else None,
        )
    )
    db.commit()

    return ChatActionResponse(
        response=reply,
        reply=reply,
        actions=[ChatAction(**a) for a in actions],
        tokens_used=tokens,
    )


CHAT_HISTORY_LIMIT = 200


@router.get("/chat/history")
def chat_history(db: Session = Depends(get_db)):
    """Saved main-chat messages, oldest first (most recent CHAT_HISTORY_LIMIT)."""
    rows = (
        db.query(AdvisorMessage)
        .order_by(AdvisorMessage.id.desc())
        .limit(CHAT_HISTORY_LIMIT)
        .all()
    )
    return [
        {
            "id": m.id,
            "role": m.role,
            "text": m.text,
            "actions": json.loads(m.actions_json) if m.actions_json else [],
            # Naive UTC; mark it so the browser converts to local time.
            "created_at": m.created_at.isoformat() + "Z",
        }
        for m in reversed(rows)
    ]


@router.delete("/chat/history", status_code=204)
def clear_chat_history(db: Session = Depends(get_db)):
    db.query(AdvisorMessage).delete()
    db.commit()


@router.post("/scenario")
def scenario_endpoint(body: ScenarioRequest, db: Session = Depends(get_db)):
    if not settings.ANTHROPIC_API_KEY:
        raise HTTPException(
            status_code=503,
            detail="AI features unavailable — ANTHROPIC_API_KEY not configured.",
        )

    if not body.scenario.strip():
        raise HTTPException(status_code=400, detail="Scenario cannot be empty.")

    try:
        result = scenario_analysis(body.scenario, body.time_horizons, db)
    except ValueError as e:
        raise HTTPException(status_code=500, detail=str(e))
    except Exception:
        logger.exception("Failed to analyze scenario")
        raise HTTPException(status_code=500, detail="Failed to analyze scenario.")

    return result


@router.get("/tax-insights")
def tax_insights_endpoint(db: Session = Depends(get_db)):
    if not settings.ANTHROPIC_API_KEY:
        raise HTTPException(
            status_code=503,
            detail="AI features unavailable — ANTHROPIC_API_KEY not configured.",
        )

    try:
        result = tax_insights(db)
    except Exception:
        logger.exception("Failed to generate tax insights")
        raise HTTPException(status_code=500, detail="Failed to generate tax insights.")

    return result


@router.post("/insight-chat", response_model=ChatResponse)
def insight_chat_endpoint(body: InsightChatRequest, db: Session = Depends(get_db)):
    if not settings.ANTHROPIC_API_KEY:
        raise HTTPException(
            status_code=503,
            detail="AI features unavailable — ANTHROPIC_API_KEY not configured.",
        )

    if not body.message.strip():
        raise HTTPException(status_code=400, detail="Message cannot be empty.")

    try:
        response_text, tokens = insight_chat(
            insight_title=body.insight_title,
            insight_detail=body.insight_detail,
            message=body.message,
            history=body.history,
            db=db,
        )
    except Exception as e:
        logger.exception("Failed to get insight chat response")
        raise HTTPException(status_code=500, detail="Failed to get AI response.")

    return ChatResponse(response=response_text, tokens_used=tokens)


# ── Weekly Digest ───────────────────────────────────────────────────

def _digest_to_dict(digest: Digest) -> dict:
    return {
        "id": digest.id,
        "week_label": digest.week_label,
        "generated_at": digest.generated_at.isoformat() if digest.generated_at else None,
        "is_read": digest.is_read,
        "dismissed_at": digest.dismissed_at.isoformat() if digest.dismissed_at else None,
        "sections": json.loads(digest.content_json) if digest.content_json else {},
    }


def _current_week_label() -> str:
    today = _dt.date.today()
    monday = today - _dt.timedelta(days=today.weekday())
    sunday = monday + _dt.timedelta(days=6)
    return f"Week of {monday.strftime('%b %d')} - {sunday.strftime('%b %d, %Y')}"


@router.get("/weekly-digest")
def weekly_digest_endpoint(db: Session = Depends(get_db)):
    """Read-only: return the latest weekly digest, or null if none exists."""
    latest = (
        db.query(Digest)
        .order_by(Digest.generated_at.desc())
        .first()
    )
    if not latest:
        return None
    return _digest_to_dict(latest)


@router.post("/weekly-digest/generate")
def generate_weekly_digest_endpoint(db: Session = Depends(get_db)):
    """Generate the current week's digest idempotently (returns existing if present)."""
    if not settings.ANTHROPIC_API_KEY:
        raise HTTPException(
            status_code=503,
            detail="AI features unavailable — ANTHROPIC_API_KEY not configured.",
        )

    week_label = _current_week_label()

    existing = db.query(Digest).filter(Digest.week_label == week_label).first()
    if existing:
        return _digest_to_dict(existing)

    try:
        sections = generate_weekly_digest(db)
    except Exception:
        logger.exception("Failed to generate weekly digest")
        raise HTTPException(status_code=500, detail="Failed to generate weekly digest.")

    digest = Digest(
        week_label=week_label,
        content_json=json.dumps(sections),
        generated_at=_dt.datetime.now(_dt.timezone.utc),
    )
    db.add(digest)
    try:
        db.commit()
    except IntegrityError:
        # Another writer created this week's digest concurrently — return theirs
        db.rollback()
        existing = db.query(Digest).filter(Digest.week_label == week_label).first()
        if existing:
            return _digest_to_dict(existing)
        raise HTTPException(status_code=500, detail="Failed to save weekly digest.")
    db.refresh(digest)

    # Prune old digests — keep last 12 weeks
    all_digests = db.query(Digest).order_by(Digest.generated_at.desc()).all()
    if len(all_digests) > 12:
        for old in all_digests[12:]:
            db.delete(old)
        db.commit()

    return _digest_to_dict(digest)


# ── Monthly Spending Review ─────────────────────────────────────────

def _review_to_dict(review: MonthlyReview) -> dict:
    return {
        "id": review.id,
        "month_label": review.month_label,
        "content": json.loads(review.content_json) if review.content_json else {},
        "created_at": review.created_at.isoformat() if review.created_at else None,
    }


@router.get("/monthly-review")
def monthly_review_endpoint(db: Session = Depends(get_db)):
    """Read-only: return the latest monthly review, or null if none exists."""
    latest = (
        db.query(MonthlyReview)
        .order_by(MonthlyReview.id.desc())
        .first()
    )
    if not latest:
        return None
    return _review_to_dict(latest)


@router.post("/monthly-review/generate")
def generate_monthly_review_endpoint(db: Session = Depends(get_db)):
    """Generate the previous calendar month's review idempotently
    (returns the existing row if present — no second Claude call)."""
    if not settings.ANTHROPIC_API_KEY:
        raise HTTPException(
            status_code=503,
            detail="AI features unavailable — ANTHROPIC_API_KEY not configured.",
        )

    month_label = previous_month_label()

    existing = db.query(MonthlyReview).filter(MonthlyReview.month_label == month_label).first()
    if existing:
        return _review_to_dict(existing)

    try:
        month_label, content = generate_monthly_review(db)
    except ValueError as e:
        # Unparseable AI output — do NOT persist garbage
        raise HTTPException(status_code=502, detail=str(e))
    except Exception:
        logger.exception("Failed to generate monthly review")
        raise HTTPException(status_code=500, detail="Failed to generate monthly review.")

    review = MonthlyReview(
        month_label=month_label,
        content_json=json.dumps(content),
        created_at=_dt.datetime.now(_dt.timezone.utc),
    )
    db.add(review)
    try:
        db.commit()
    except IntegrityError:
        # Another writer created this month's review concurrently — return theirs
        db.rollback()
        existing = db.query(MonthlyReview).filter(MonthlyReview.month_label == month_label).first()
        if existing:
            return _review_to_dict(existing)
        raise HTTPException(status_code=500, detail="Failed to save monthly review.")
    db.refresh(review)

    return _review_to_dict(review)


@router.get("/digests")
def digests_history(limit: int = Query(12, le=52), db: Session = Depends(get_db)):
    """Return the last N weekly digests."""
    digests = (
        db.query(Digest)
        .order_by(Digest.generated_at.desc())
        .limit(limit)
        .all()
    )

    return [
        {
            "id": d.id,
            "week_label": d.week_label,
            "generated_at": d.generated_at.isoformat() if d.generated_at else None,
            "is_read": d.is_read,
            "headline": json.loads(d.content_json).get("headline", "") if d.content_json else "",
        }
        for d in digests
    ]


@router.post("/digests/{digest_id}/read")
def mark_digest_read(digest_id: int, db: Session = Depends(get_db)):
    """Mark a digest as read."""
    digest = db.query(Digest).filter(Digest.id == digest_id).first()
    if not digest:
        raise HTTPException(status_code=404, detail="Digest not found.")
    digest.is_read = True
    db.commit()
    return {"status": "ok"}


@router.post("/digests/{digest_id}/dismiss")
def dismiss_digest(digest_id: int, db: Session = Depends(get_db)):
    """Dismiss a digest card from the dashboard."""
    digest = db.query(Digest).filter(Digest.id == digest_id).first()
    if not digest:
        raise HTTPException(status_code=404, detail="Digest not found.")
    digest.dismissed_at = _dt.datetime.now(_dt.timezone.utc)
    digest.is_read = True
    db.commit()
    return {"status": "ok"}


@router.get("/digests/{digest_id}")
def get_digest_detail(digest_id: int, db: Session = Depends(get_db)):
    """Get a single digest by ID with full content."""
    digest = db.query(Digest).filter(Digest.id == digest_id).first()
    if not digest:
        raise HTTPException(status_code=404, detail="Digest not found.")
    return {
        "id": digest.id,
        "week_label": digest.week_label,
        "generated_at": digest.generated_at.isoformat() if digest.generated_at else None,
        "is_read": digest.is_read,
        "dismissed_at": digest.dismissed_at.isoformat() if digest.dismissed_at else None,
        "sections": json.loads(digest.content_json) if digest.content_json else {},
    }

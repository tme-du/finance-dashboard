import logging

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.database import get_db
from app.services.ai_service import build_financial_context, client, MODEL
from app.services.retirement_service import calculate_retirement_projection

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/retirement", tags=["retirement"])


# ── Schemas ──────────────────────────────────────────────────────────

class ProjectionRequest(BaseModel):
    current_age: int
    retirement_age: int
    current_savings: float
    monthly_contribution: float
    expected_annual_return: float
    retirement_monthly_expense: float


class ProjectionPoint(BaseModel):
    age: int
    year: int
    balance: float


class ProjectionResponse(BaseModel):
    total_at_retirement: float
    required_nest_egg: float
    on_track: bool
    shortfall: float
    current_monthly_contribution: float
    needed_monthly_contribution: float
    contribution_gap: float
    years_to_retirement: int
    yearly_projection: list[ProjectionPoint]


class AIAnalysisRequest(BaseModel):
    current_age: int
    retirement_age: int
    current_savings: float
    monthly_contribution: float
    expected_annual_return: float
    retirement_monthly_expense: float
    total_at_retirement: float
    required_nest_egg: float
    on_track: bool
    shortfall: float
    current_monthly_contribution_result: float
    needed_monthly_contribution: float
    contribution_gap: float


class AIAnalysisResponse(BaseModel):
    analysis: str
    tokens_used: int


# ── Endpoints ────────────────────────────────────────────────────────

@router.post("/project", response_model=ProjectionResponse)
def project(body: ProjectionRequest):
    if body.current_age >= body.retirement_age:
        raise HTTPException(
            status_code=400,
            detail="Retirement age must be greater than current age.",
        )
    if body.current_age < 1 or body.retirement_age > 120:
        raise HTTPException(status_code=400, detail="Invalid age range.")

    result = calculate_retirement_projection(
        current_age=body.current_age,
        retirement_age=body.retirement_age,
        current_savings=body.current_savings,
        monthly_contribution=body.monthly_contribution,
        expected_annual_return=body.expected_annual_return,
        retirement_monthly_expense=body.retirement_monthly_expense,
    )
    return result


@router.post("/ai-analysis", response_model=AIAnalysisResponse)
def ai_analysis(body: AIAnalysisRequest, db: Session = Depends(get_db)):
    if not settings.ANTHROPIC_API_KEY:
        raise HTTPException(
            status_code=503,
            detail="AI features unavailable — ANTHROPIC_API_KEY not configured.",
        )

    ctx = build_financial_context(db)

    prompt = f"""Analyze this retirement projection for the Mabaje family:

Current age: {body.current_age}
Retirement age: {body.retirement_age}
Projected balance at retirement: ${body.total_at_retirement:,.0f}
Required nest egg (4% rule): ${body.required_nest_egg:,.0f}
On track: {body.on_track}
Shortfall: ${body.shortfall:,.0f}
Current monthly contribution: ${body.monthly_contribution:,.0f}
Needed monthly contribution: ${body.needed_monthly_contribution:,.0f}
Contribution gap: ${body.contribution_gap:,.0f}
Expected annual return: {body.expected_annual_return * 100:.1f}%
Desired monthly retirement budget: ${body.retirement_monthly_expense:,.0f}

Their current financial picture:
Net worth: ${ctx['net_worth']:,.0f}
Monthly income: ${ctx['income']:,.0f}
Monthly expenses: ${ctx['expenses']:,.0f}

Give a 3-4 sentence analysis: are they on track, what's the single most important
action they should take, and one specific optimization (Roth vs traditional,
contribution increase, etc.). Be direct and use their real numbers."""

    try:
        response = client.messages.create(
            model=MODEL,
            max_tokens=512,
            messages=[{"role": "user", "content": prompt}],
        )
        text = response.content[0].text
        tokens = response.usage.output_tokens
    except Exception as e:
        logger.exception("Failed to get retirement AI analysis")
        raise HTTPException(
            status_code=500, detail="Failed to get AI analysis."
        )

    return AIAnalysisResponse(analysis=text, tokens_used=tokens)

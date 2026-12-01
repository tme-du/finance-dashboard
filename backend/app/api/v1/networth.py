import datetime as _dt
from typing import Optional

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.scheduler import last_run, scheduler
from app.models.net_worth_snapshot import NetWorthSnapshot as NetWorthSnapshotModel
from app.services.networth_service import (
    calculate_current_networth,
    get_history,
    get_milestones,
    get_monthly_breakdown,
    get_wealth_score_with_ai,
    take_snapshot,
)

router = APIRouter(prefix="/networth", tags=["net worth"])


class NetWorthCurrent(BaseModel):
    total_assets: float
    total_liabilities: float
    net_worth: float
    breakdown: dict


class NetWorthSnapshotOut(BaseModel):
    id: int
    date: _dt.date
    total_assets: float
    total_liabilities: float
    net_worth: float
    snapshot_data: Optional[dict] = None
    created_at: _dt.datetime

    model_config = {"from_attributes": True}


@router.get("/current", response_model=NetWorthCurrent)
def current_networth(db: Session = Depends(get_db)):
    return calculate_current_networth(db)


@router.get("/history", response_model=list[NetWorthSnapshotOut])
def networth_history(
    period: str = Query("30d", pattern="^(7d|30d|90d|1y|all)$"),
    db: Session = Depends(get_db),
):
    return get_history(db, period)


@router.get("/monthly")
def networth_monthly(months: int = Query(12, ge=1, le=60), db: Session = Depends(get_db)):
    return get_monthly_breakdown(db, months)


@router.post("/snapshot", response_model=NetWorthSnapshotOut)
def create_snapshot(db: Session = Depends(get_db)):
    return take_snapshot(db)


@router.get("/milestones")
def milestones(db: Session = Depends(get_db)):
    return get_milestones(db)


@router.get("/wealth-score")
def wealth_score(db: Session = Depends(get_db)):
    return get_wealth_score_with_ai(db)


@router.get("/scheduler-status")
def scheduler_status(db: Session = Depends(get_db)):
    from app.core import scheduler as sched_module

    job = scheduler.get_job("daily_snapshot")
    next_run = job.next_run_time.isoformat() if job and job.next_run_time else None
    total = db.query(NetWorthSnapshotModel).count()

    return {
        "enabled": scheduler.running,
        "next_run": next_run,
        "last_run": sched_module.last_run.isoformat() if sched_module.last_run else None,
        "total_snapshots": total,
    }

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.models.account import Account
from app.models.goal import Goal
from app.schemas.goal import GoalCreate, GoalOut, GoalUpdate

router = APIRouter(prefix="/goals", tags=["goals"])


def _goal_to_out(goal: Goal, db: Session) -> GoalOut:
    target = float(goal.target_amount) if goal.target_amount else 0
    current = float(goal.current_amount) if goal.current_amount else 0

    linked_account_name: Optional[str] = None
    auto_tracked = False
    if goal.linked_account_id is not None:
        account = db.get(Account, goal.linked_account_id)
        if account is not None:
            # Live self-tracking: current amount mirrors the account balance
            # (floored at 0 so negative balances don't produce negative progress).
            current = max(float(account.current_balance or 0), 0.0)
            linked_account_name = account.name
            auto_tracked = True
        # Linked account deleted/missing → fall back to stored current_amount

    progress = round(current / target * 100, 2) if target > 0 else 0.0

    data = GoalOut.model_validate(goal).model_dump()
    data["current_amount"] = current
    data["progress_pct"] = progress
    data["linked_account_name"] = linked_account_name
    data["auto_tracked"] = auto_tracked
    return GoalOut(**data)


def _validate_linked_account(db: Session, linked_account_id: Optional[int]) -> None:
    if linked_account_id is not None and db.get(Account, linked_account_id) is None:
        raise HTTPException(
            status_code=400,
            detail=f"Account {linked_account_id} not found — cannot link goal to it.",
        )


@router.get("", response_model=list[GoalOut])
def list_goals(
    status: Optional[str] = Query(None, pattern="^(active|completed|paused)$"),
    goal_type: Optional[str] = Query(None, pattern="^(savings|debt_payoff|investment|emergency_fund)$"),
    db: Session = Depends(get_db),
):
    query = db.query(Goal)
    if status:
        query = query.filter(Goal.status == status)
    if goal_type:
        query = query.filter(Goal.goal_type == goal_type)

    goals = query.order_by(Goal.created_at.desc()).all()
    return [_goal_to_out(g, db) for g in goals]


@router.post("", response_model=GoalOut, status_code=201)
def create_goal(body: GoalCreate, db: Session = Depends(get_db)):
    _validate_linked_account(db, body.linked_account_id)
    goal = Goal(**body.model_dump())
    db.add(goal)
    db.commit()
    db.refresh(goal)
    return _goal_to_out(goal, db)


@router.patch("/{goal_id}", response_model=GoalOut)
def update_goal(goal_id: int, body: GoalUpdate, db: Session = Depends(get_db)):
    goal = db.get(Goal, goal_id)
    if not goal:
        raise HTTPException(status_code=404, detail="Goal not found")

    updates = body.model_dump(exclude_unset=True)

    # The link state after this update (explicit null unlinks)
    if "linked_account_id" in updates:
        _validate_linked_account(db, updates["linked_account_id"])
        effective_link = updates["linked_account_id"]
    else:
        effective_link = goal.linked_account_id

    if effective_link is not None and "current_amount" in updates:
        raise HTTPException(
            status_code=400,
            detail=(
                "This goal is auto-tracked from a linked account — its current "
                "amount mirrors the account balance and cannot be set manually. "
                "Unlink the account (linked_account_id: null) to track it manually."
            ),
        )

    for field, value in updates.items():
        setattr(goal, field, value)

    db.commit()
    db.refresh(goal)
    return _goal_to_out(goal, db)


@router.delete("/{goal_id}", status_code=204)
def delete_goal(goal_id: int, db: Session = Depends(get_db)):
    goal = db.get(Goal, goal_id)
    if not goal:
        raise HTTPException(status_code=404, detail="Goal not found")

    db.delete(goal)
    db.commit()

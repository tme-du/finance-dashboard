import datetime as _dt
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.models.account import Account
from app.models.asset import Asset, AssetValuation
from app.services.asset_service import ensure_purchase_valuation, serialize
from app.services.networth_service import LIABILITY_TYPES, take_snapshot

router = APIRouter(prefix="/assets", tags=["assets"])

AssetType = Literal["real_estate", "land", "business", "other"]
AssetStatus = Literal["planned", "owned", "sold"]


class AssetIn(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    asset_type: AssetType
    status: AssetStatus = "planned"
    address_line1: Optional[str] = Field(default=None, max_length=255)
    address_line2: Optional[str] = Field(default=None, max_length=255)
    city: Optional[str] = Field(default=None, max_length=120)
    state: Optional[str] = Field(default=None, pattern="^[A-Z]{2}$")
    postal_code: Optional[str] = Field(default=None, pattern=r"^\d{5}(-\d{4})?$")
    location: Optional[str] = None
    notes: Optional[str] = None
    target_price: Optional[float] = Field(default=None, ge=0)
    target_date: Optional[_dt.date] = None
    goal_id: Optional[int] = None
    purchase_price: Optional[float] = Field(default=None, ge=0)
    purchase_date: Optional[_dt.date] = None
    loan_account_id: Optional[int] = None


class AssetPatch(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=255)
    asset_type: Optional[AssetType] = None
    status: Optional[AssetStatus] = None
    address_line1: Optional[str] = Field(default=None, max_length=255)
    address_line2: Optional[str] = Field(default=None, max_length=255)
    city: Optional[str] = Field(default=None, max_length=120)
    state: Optional[str] = Field(default=None, pattern="^[A-Z]{2}$")
    postal_code: Optional[str] = Field(default=None, pattern=r"^\d{5}(-\d{4})?$")
    location: Optional[str] = None
    notes: Optional[str] = None
    target_price: Optional[float] = Field(default=None, ge=0)
    target_date: Optional[_dt.date] = None
    goal_id: Optional[int] = None
    purchase_price: Optional[float] = Field(default=None, ge=0)
    purchase_date: Optional[_dt.date] = None
    loan_account_id: Optional[int] = None


class ValuationIn(BaseModel):
    date: _dt.date
    value: float = Field(ge=0)
    source: Literal["appraisal", "estimate"] = "appraisal"
    note: Optional[str] = Field(default=None, max_length=500)


def _get(db: Session, asset_id: int) -> Asset:
    asset = db.get(Asset, asset_id)
    if asset is None:
        raise HTTPException(status_code=404, detail="Asset not found")
    return asset


def _validate(db: Session, asset: Asset) -> None:
    if asset.status in ("owned", "sold") and (asset.purchase_price is None or asset.purchase_date is None):
        raise HTTPException(status_code=422, detail="Owned assets need a purchase price and date")
    if asset.loan_account_id is not None:
        loan = db.get(Account, asset.loan_account_id)
        if loan is None or loan.type not in LIABILITY_TYPES:
            raise HTTPException(status_code=422, detail="Linked loan must be a loan or credit account")


def _save(db: Session, asset: Asset) -> dict:
    _validate(db, asset)
    ensure_purchase_valuation(db, asset)
    db.commit()
    db.refresh(asset)
    take_snapshot(db)
    return serialize(db, asset)


@router.get("")
def list_assets(db: Session = Depends(get_db)):
    assets = db.query(Asset).order_by(Asset.created_at.asc()).all()
    items = [serialize(db, a) for a in assets]
    owned = [i for i in items if i["status"] == "owned"]
    planned = [i for i in items if i["status"] == "planned"]
    return {
        "items": items,
        "totals": {
            "owned_value": round(sum(i["current_value"] or 0 for i in owned), 2),
            "owned_equity": round(sum(i["equity"] or 0 for i in owned), 2),
            "owned_gain": round(sum(i["gain"] or 0 for i in owned), 2),
            "planned_cost": round(sum(i["target_price"] or 0 for i in planned), 2),
            "owned_count": len(owned),
            "planned_count": len(planned),
        },
    }


@router.post("")
def create_asset(body: AssetIn, db: Session = Depends(get_db)):
    asset = Asset(**body.model_dump())
    db.add(asset)
    return _save(db, asset)


@router.patch("/{asset_id}")
def update_asset(asset_id: int, body: AssetPatch, db: Session = Depends(get_db)):
    asset = _get(db, asset_id)
    for k, v in body.model_dump(exclude_unset=True).items():
        setattr(asset, k, v)
    return _save(db, asset)


@router.delete("/{asset_id}")
def delete_asset(asset_id: int, db: Session = Depends(get_db)):
    db.delete(_get(db, asset_id))
    db.commit()
    take_snapshot(db)
    return {"ok": True}


@router.post("/{asset_id}/valuations")
def add_valuation(asset_id: int, body: ValuationIn, db: Session = Depends(get_db)):
    asset = _get(db, asset_id)
    if asset.status != "owned":
        raise HTTPException(status_code=422, detail="Only owned assets have valuations")
    asset.valuations.append(AssetValuation(**body.model_dump()))
    return _save(db, asset)


@router.delete("/{asset_id}/valuations/{valuation_id}")
def delete_valuation(asset_id: int, valuation_id: int, db: Session = Depends(get_db)):
    asset = _get(db, asset_id)
    v = next((v for v in asset.valuations if v.id == valuation_id), None)
    if v is None:
        raise HTTPException(status_code=404, detail="Valuation not found")
    if v.source == "purchase":
        raise HTTPException(status_code=422, detail="Edit the purchase price instead")
    asset.valuations.remove(v)
    return _save(db, asset)

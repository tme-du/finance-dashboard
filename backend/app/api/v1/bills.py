from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.models.bill import Bill
from app.schemas.bill import BillCreate, BillOut, BillUpdate

router = APIRouter(prefix="/bills", tags=["bills"])


@router.get("", response_model=list[BillOut])
def list_bills(db: Session = Depends(get_db)):
    return db.query(Bill).order_by(Bill.id).all()


@router.post("", response_model=BillOut, status_code=201)
def create_bill(body: BillCreate, db: Session = Depends(get_db)):
    bill = Bill(**body.model_dump())
    db.add(bill)
    db.commit()
    db.refresh(bill)
    return bill


@router.patch("/{bill_id}", response_model=BillOut)
def update_bill(bill_id: int, body: BillUpdate, db: Session = Depends(get_db)):
    bill = db.get(Bill, bill_id)
    if not bill:
        raise HTTPException(status_code=404, detail="Bill not found")

    updates = body.model_dump(exclude_unset=True)
    for field, value in updates.items():
        setattr(bill, field, value)

    db.commit()
    db.refresh(bill)
    return bill


@router.delete("/{bill_id}", status_code=204)
def delete_bill(bill_id: int, db: Session = Depends(get_db)):
    bill = db.get(Bill, bill_id)
    if not bill:
        raise HTTPException(status_code=404, detail="Bill not found")

    db.delete(bill)
    db.commit()

from typing import Optional

from pydantic import BaseModel


class BillCreate(BaseModel):
    name: str
    amount: Optional[float] = None


class BillUpdate(BaseModel):
    name: Optional[str] = None
    amount: Optional[float] = None


class BillOut(BaseModel):
    id: int
    name: str
    amount: Optional[float] = None

    model_config = {"from_attributes": True}

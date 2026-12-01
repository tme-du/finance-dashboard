from datetime import datetime
from typing import Optional

from sqlalchemy import Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class OwnTransferKeyword(Base):
    """A payee name that is really the user's own account (e.g. "Navy" for a
    Navy Federal account Plaid can't see). Zelle/Cash App payments matching it
    are internal transfers, not money sent to people."""

    __tablename__ = "own_transfer_keywords"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    keyword: Mapped[str] = mapped_column(String(100), nullable=False, unique=True, index=True)
    created_at: Mapped[Optional[datetime]] = mapped_column(default=datetime.utcnow)

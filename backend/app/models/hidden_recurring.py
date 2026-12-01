from datetime import datetime
from typing import Optional

from sqlalchemy import Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class HiddenRecurring(Base):
    """A merchant the user removed from recurring/upcoming detection
    (e.g. a grocery store visited often enough to look like a subscription)."""

    __tablename__ = "hidden_recurring"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    normalized_name: Mapped[str] = mapped_column(String(255), nullable=False, unique=True, index=True)
    display_name: Mapped[str] = mapped_column(String(255), nullable=False)
    created_at: Mapped[Optional[datetime]] = mapped_column(default=datetime.utcnow)

from datetime import datetime

from sqlalchemy import String
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class MonthlyReview(Base):
    """AI monthly spending review. month_label is the month REVIEWED
    (the previous calendar month), e.g. "2026-08"."""

    __tablename__ = "monthly_reviews"

    id: Mapped[int] = mapped_column(primary_key=True)
    month_label: Mapped[str] = mapped_column(String, unique=True, index=True)
    content_json: Mapped[str] = mapped_column(String)  # {"stats": {...}, "review": {...}} as JSON
    created_at: Mapped[datetime] = mapped_column(default=datetime.utcnow)

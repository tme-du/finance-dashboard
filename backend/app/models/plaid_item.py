from datetime import datetime
from typing import Optional

from sqlalchemy import Boolean, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class PlaidItem(Base):
    __tablename__ = "plaid_items"

    id: Mapped[int] = mapped_column(primary_key=True)
    item_id: Mapped[Optional[str]] = mapped_column(String(100), unique=True, index=True, nullable=True)
    access_token: Mapped[str] = mapped_column(String(255), unique=True, index=True)
    sync_cursor: Mapped[Optional[str]] = mapped_column(Text)
    needs_relink: Mapped[bool] = mapped_column(Boolean, default=False)
    last_synced: Mapped[Optional[datetime]] = mapped_column()
    created_at: Mapped[datetime] = mapped_column(default=datetime.utcnow)

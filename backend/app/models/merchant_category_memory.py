from datetime import datetime
from typing import Optional

from sqlalchemy import Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class MerchantCategoryMemory(Base):
    __tablename__ = "merchant_category_memory"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    merchant_name: Mapped[str] = mapped_column(String(255), nullable=False, unique=True, index=True)
    category: Mapped[str] = mapped_column(String(100), nullable=False)
    override_count: Mapped[int] = mapped_column(Integer, default=1)
    last_updated: Mapped[Optional[datetime]] = mapped_column(default=datetime.utcnow)

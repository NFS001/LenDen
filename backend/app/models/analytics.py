from datetime import datetime

from sqlalchemy import Boolean, CheckConstraint, DateTime, ForeignKey, Index, UniqueConstraint, func, text
from sqlalchemy.orm import Mapped, mapped_column

from app.models.core import Base


class ShopAnalyticsPermission(Base):
    __tablename__ = "shop_analytics_permissions"
    __table_args__ = (
        Index("ix_shop_analytics_retailer_id", "retailer_id"),
        Index("ix_shop_analytics_supplier_id", "supplier_id"),
        UniqueConstraint("retailer_id", "supplier_id", name="uq_shop_analytics_retailer_supplier"),
        CheckConstraint("retailer_id <> supplier_id", name="ck_shop_analytics_distinct_parties"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    retailer_id: Mapped[int] = mapped_column(ForeignKey("businesses.id"), nullable=False)
    supplier_id: Mapped[int] = mapped_column(ForeignKey("businesses.id"), nullable=False)
    granted: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default=text("false"))
    granted_by_id: Mapped[int] = mapped_column(ForeignKey("businesses.id"), nullable=False)
    granted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )

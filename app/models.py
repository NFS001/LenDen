from datetime import datetime

from sqlalchemy import Boolean, CheckConstraint, DateTime, Numeric, String, func, text
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    pass


MONEY = Numeric(16, 2)
PERCENT = Numeric(5, 2)


class Business(Base):
    __tablename__ = "businesses"
    __table_args__ = (
        CheckConstraint("role IN ('retailer', 'supplier', 'admin')", name="business_role"),
        CheckConstraint(
            "verification_status IN ('pending', 'needs_review', 'approved', 'rejected')",
            name="business_verification_status",
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(120))
    email: Mapped[str] = mapped_column(String(254), unique=True)
    password_hash: Mapped[str] = mapped_column(String(255))
    role: Mapped[str] = mapped_column(String(16))
    verified: Mapped[bool] = mapped_column(Boolean, default=False)
    allows_pending_edits: Mapped[bool] = mapped_column(Boolean, default=False)
    allows_pending_cancellations: Mapped[bool] = mapped_column(Boolean, default=False)
    owner_name: Mapped[str | None] = mapped_column(String(120))
    phone: Mapped[str | None] = mapped_column(String(16), unique=True)  # normalised +8801XXXXXXXXX
    address: Mapped[str | None] = mapped_column(String(255))
    area: Mapped[str | None] = mapped_column(String(100))
    trade_license_no: Mapped[str | None] = mapped_column(String(40))
    tin: Mapped[str | None] = mapped_column(String(20))
    phone_verified: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))
    verification_status: Mapped[str] = mapped_column(String(16), default="pending", server_default="pending")
    verification_reason: Mapped[str | None] = mapped_column(String(400))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

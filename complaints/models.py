from datetime import datetime

from sqlalchemy import CheckConstraint, DateTime, Text, func
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    pass


class Complaint(Base):
    __tablename__ = "complaints"
    __table_args__ = (
        CheckConstraint("description ~ '[^[:space:]]'", name="ck_complaints_description"),
        CheckConstraint(
            "order_id ~ '[^[:space:]]' AND store_id ~ '[^[:space:]]' "
            "AND supplier_id ~ '[^[:space:]]' AND "
            "(order_line_id IS NULL OR order_line_id ~ '[^[:space:]]')",
            name="ck_complaints_external_ids",
        ),
    )

    complaint_id: Mapped[int] = mapped_column(primary_key=True)
    order_id: Mapped[str]
    order_line_id: Mapped[str | None]
    store_id: Mapped[str]
    supplier_id: Mapped[str]
    description: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(server_default="open")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

from datetime import datetime

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Text, func
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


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
    replies: Mapped[list["SupplierReply"]] = relationship(order_by="SupplierReply.reply_id")
    decisions: Mapped[list["ComplaintDecision"]] = relationship(order_by="ComplaintDecision.decision_id")


class ComplaintDecision(Base):
    __tablename__ = "complaint_decisions"
    __table_args__ = (CheckConstraint("reason ~ '[^[:space:]]'", name="ck_complaint_decision_reason"),)

    decision_id: Mapped[int] = mapped_column(primary_key=True)
    complaint_id: Mapped[int] = mapped_column(ForeignKey("complaints.complaint_id"), index=True)
    status: Mapped[str]
    actor_role: Mapped[str]
    actor_id: Mapped[str]
    reason: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class SupplierReply(Base):
    __tablename__ = "complaint_supplier_replies"
    __table_args__ = (CheckConstraint("message ~ '[^[:space:]]'", name="ck_supplier_reply_message"),)

    reply_id: Mapped[int] = mapped_column(primary_key=True)
    complaint_id: Mapped[int] = mapped_column(ForeignKey("complaints.complaint_id"), index=True)
    supplier_id: Mapped[str]
    message: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

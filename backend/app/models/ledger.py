from datetime import date, datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.complaints import Complaint
from app.models.core import MONEY, Base


class Inspection(Base):
    __tablename__ = "delivery_inspections"
    __table_args__ = (CheckConstraint("confirmed_at IS NULL OR witnessed_at IS NOT NULL"),)
    order_id: Mapped[int] = mapped_column(ForeignKey("orders.id"), primary_key=True)
    stop_id: Mapped[int] = mapped_column(ForeignKey("delivery_plan_stops.id"), unique=True)
    agent_id: Mapped[int | None] = mapped_column(ForeignKey("businesses.id"), index=True)
    assigned_by: Mapped[int | None] = mapped_column(ForeignKey("businesses.id"))
    assigned_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    witnessed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    witness_evidence: Mapped[str | None]
    retailer_evidence: Mapped[str | None]
    lines: Mapped[list["InspectionLine"]] = relationship(order_by="InspectionLine.allocation_id")


class InspectionLine(Base):
    __tablename__ = "inspection_lines"
    __table_args__ = (
        CheckConstraint("expected > 0 AND pack_size > 0 AND unit_pack_price >= 0"),
        CheckConstraint("delivered BETWEEN 0 AND expected AND correct BETWEEN 0 AND delivered"),
        CheckConstraint("accepted BETWEEN 0 AND expected"),
    )
    allocation_id: Mapped[int] = mapped_column(ForeignKey("stock_allocations.id"), primary_key=True)
    order_id: Mapped[int] = mapped_column(ForeignKey("delivery_inspections.order_id"), index=True)
    expected: Mapped[int]
    pack_size: Mapped[int]
    unit_pack_price: Mapped[Decimal] = mapped_column(MONEY)
    delivered: Mapped[int | None]
    correct: Mapped[int | None]
    observation: Mapped[str | None]
    accepted: Mapped[int | None]
    retailer_reason: Mapped[str | None]


class DeliveryReport(Base):
    __tablename__ = "inspection_reports"
    __table_args__ = (
        UniqueConstraint("order_id", "reporter_id"),
        CheckConstraint("reporter_id <> accused_id AND category IN ('supplier_fault','receipt_denial')"),
    )
    complaint_id: Mapped[int] = mapped_column(ForeignKey(Complaint.complaint_id), primary_key=True)
    order_id: Mapped[int] = mapped_column(ForeignKey("delivery_inspections.order_id"), index=True)
    reporter_id: Mapped[int] = mapped_column(ForeignKey("businesses.id"))
    accused_id: Mapped[int] = mapped_column(ForeignKey("businesses.id"), index=True)
    category: Mapped[str]
    evidence: Mapped[str]
    case: Mapped[Complaint] = relationship(Complaint)


class LedgerCorrection(Base):
    __tablename__ = "ledger_corrections"
    __table_args__ = (
        UniqueConstraint("requester_id", "request_id"),
        CheckConstraint("status IN ('pending','approved','rejected')"),
        CheckConstraint("new_units >= 0 AND previous_units >= 0"),
        CheckConstraint("kind IN ('accepted_units','void_payment','payment_time','overturn_report')"),
        CheckConstraint(
            "(kind = 'accepted_units') = (allocation_id IS NOT NULL AND new_units IS NOT NULL)"
        ),
        CheckConstraint("(kind IN ('void_payment','payment_time')) = (payment_id IS NOT NULL)"),
        CheckConstraint("(kind = 'payment_time') = (payment_at IS NOT NULL)"),
        CheckConstraint("(kind = 'overturn_report') = (report_id IS NOT NULL)"),
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    order_id: Mapped[int] = mapped_column(ForeignKey("delivery_inspections.order_id"), index=True)
    request_id: Mapped[UUID]
    requester_id: Mapped[int] = mapped_column(ForeignKey("businesses.id"))
    kind: Mapped[str]
    reason: Mapped[str]
    allocation_id: Mapped[int | None] = mapped_column(ForeignKey("inspection_lines.allocation_id"))
    payment_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    previous_units: Mapped[int | None]
    new_units: Mapped[int | None]
    payment_id: Mapped[int | None] = mapped_column(ForeignKey("payment_records.id"))
    report_id: Mapped[int | None] = mapped_column(ForeignKey("inspection_reports.complaint_id"))
    status: Mapped[str] = mapped_column(server_default="pending")
    resolved_by: Mapped[int | None] = mapped_column(ForeignKey("businesses.id"))
    decision_reason: Mapped[str | None]
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    amount_change: Mapped[Decimal | None] = mapped_column(MONEY)
    due_date: Mapped[date | None]


class PaymentVerification(Base):
    __tablename__ = "manual_payment_verifications"
    payment_id: Mapped[int] = mapped_column(ForeignKey("payment_records.id"), primary_key=True)
    verified_by: Mapped[int] = mapped_column(ForeignKey("businesses.id"))
    evidence: Mapped[str]


class LateIncident(Base):
    __tablename__ = "late_invoice_incidents"
    invoice_id: Mapped[int] = mapped_column(ForeignKey("invoices.id"), primary_key=True)
    first_recorded_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    active: Mapped[bool]

from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Integer,
    String,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.core import Base, MONEY, PERCENT


class Invoice(Base):
    __tablename__ = "invoices"
    __table_args__ = (
        UniqueConstraint("supplier_order_id"),
        CheckConstraint("currency = 'BDT'", name="ck_invoices_currency"),
        CheckConstraint(
            "gross_amount >= 0 AND discount_amount >= 0 AND subtotal_amount >= 0 "
            "AND adjustment_total >= 0 AND net_total >= 0 AND paid_amount >= 0",
            name="ck_invoices_nonnegative_amounts",
        ),
        CheckConstraint(
            "status IN ('unpaid', 'partially_paid', 'paid', 'overpaid')",
            name="ck_invoices_status",
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    invoice_number: Mapped[str] = mapped_column(String(40), unique=True, nullable=False)
    supplier_order_id: Mapped[int] = mapped_column(
        ForeignKey("orders.id"), nullable=False, index=True
    )
    retailer_id: Mapped[int] = mapped_column(ForeignKey("businesses.id"), nullable=False, index=True)
    supplier_id: Mapped[int] = mapped_column(ForeignKey("businesses.id"), nullable=False, index=True)
    retailer_name: Mapped[str] = mapped_column(String(120), nullable=False)
    retailer_address: Mapped[str | None] = mapped_column(String(255))
    retailer_area: Mapped[str | None] = mapped_column(String(100))
    supplier_name: Mapped[str] = mapped_column(String(120), nullable=False)
    supplier_address: Mapped[str | None] = mapped_column(String(255))
    supplier_tin: Mapped[str | None] = mapped_column(String(20))
    currency: Mapped[str] = mapped_column(String(3), nullable=False, default="BDT", server_default="BDT")
    gross_amount: Mapped[Decimal] = mapped_column(MONEY, nullable=False)
    discount_amount: Mapped[Decimal] = mapped_column(MONEY, nullable=False)
    subtotal_amount: Mapped[Decimal] = mapped_column(MONEY, nullable=False)
    adjustment_total: Mapped[Decimal] = mapped_column(
        MONEY, nullable=False, default=Decimal("0.00"), server_default="0.00"
    )
    net_total: Mapped[Decimal] = mapped_column(MONEY, nullable=False)
    paid_amount: Mapped[Decimal] = mapped_column(
        MONEY, nullable=False, default=Decimal("0.00"), server_default="0.00"
    )
    status: Mapped[str] = mapped_column(
        String(24), nullable=False, default="unpaid", server_default="unpaid"
    )
    due_date: Mapped[date | None] = mapped_column(Date, index=True)
    issued_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )
    items: Mapped[list["InvoiceItem"]] = relationship(order_by="InvoiceItem.id")
    adjustments: Mapped[list["InvoiceAdjustment"]] = relationship(order_by="InvoiceAdjustment.id")
    payments: Mapped[list["PaymentRecord"]] = relationship(order_by="PaymentRecord.id")


class InvoiceItem(Base):
    __tablename__ = "invoice_items"
    __table_args__ = (
        UniqueConstraint("invoice_id", "order_item_id", "product_id", name="uq_invoice_items_line_product"),
        CheckConstraint("pack_size > 0 AND received_units > 0", name="ck_invoice_items_positive_quantities"),
        CheckConstraint(
            "list_pack_price >= 0 AND unit_pack_price >= 0 AND gross_amount >= 0 "
            "AND discount_amount >= 0 AND line_total >= 0",
            name="ck_invoice_items_nonnegative_amounts",
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    invoice_id: Mapped[int] = mapped_column(ForeignKey("invoices.id"), nullable=False, index=True)
    order_item_id: Mapped[int] = mapped_column(ForeignKey("order_items.id"), nullable=False)
    receipt_id: Mapped[int] = mapped_column(
        ForeignKey("retailer_delivery_receipts.id"), unique=True, nullable=False
    )
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id"), nullable=False)
    is_replacement: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    product_name: Mapped[str] = mapped_column(String(140), nullable=False)
    pack_label: Mapped[str] = mapped_column(String(80), nullable=False)
    pack_size: Mapped[int] = mapped_column(Integer, nullable=False)
    received_units: Mapped[int] = mapped_column(Integer, nullable=False)
    list_pack_price: Mapped[Decimal] = mapped_column(MONEY, nullable=False)
    unit_pack_price: Mapped[Decimal] = mapped_column(MONEY, nullable=False)
    offer_code: Mapped[str | None] = mapped_column(String(64))
    offer_label: Mapped[str | None] = mapped_column(String(100))
    offer_percent: Mapped[Decimal | None] = mapped_column(PERCENT)
    gross_amount: Mapped[Decimal] = mapped_column(MONEY, nullable=False)
    discount_amount: Mapped[Decimal] = mapped_column(MONEY, nullable=False)
    line_total: Mapped[Decimal] = mapped_column(MONEY, nullable=False)


class PaymentRecord(Base):
    channel: Mapped[str | None] = mapped_column(String(20))
    __tablename__ = "payment_records"
    __table_args__ = (
        CheckConstraint("amount > 0", name="ck_payment_records_positive_amount"),
        CheckConstraint("currency = 'BDT'", name="ck_payment_records_currency"),
        CheckConstraint(
            "payment_phase IN ('advance', 'balance', 'instalment', 'full')",
            name="ck_payment_records_phase",
        ),
        CheckConstraint(
            "(is_test IS TRUE AND confirmation_status IN ('pending', 'test_confirmed', 'failed')) "
            "OR (is_test IS FALSE AND confirmation_status IN ('pending', 'verified', 'failed', 'reversed'))",
            name="ck_payment_records_test_isolation",
        ),
        CheckConstraint(
            "receipt_number IS NULL OR (confirmation_status = 'verified' AND is_test IS FALSE)",
            name="ck_payment_records_receipt_requires_verified",
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    invoice_id: Mapped[int | None] = mapped_column(ForeignKey("invoices.id"), index=True)
    supplier_order_id: Mapped[int | None] = mapped_column(ForeignKey("orders.id"), index=True)
    retailer_id: Mapped[int] = mapped_column(ForeignKey("businesses.id"), nullable=False, index=True)
    supplier_id: Mapped[int] = mapped_column(ForeignKey("businesses.id"), nullable=False, index=True)
    payment_reference: Mapped[str] = mapped_column(String(120), unique=True, nullable=False)
    provider: Mapped[str] = mapped_column(String(40), nullable=False)
    payment_phase: Mapped[str] = mapped_column(
        String(20), nullable=False, default="instalment", server_default="instalment"
    )
    amount: Mapped[Decimal] = mapped_column(MONEY, nullable=False)
    currency: Mapped[str] = mapped_column(String(3), nullable=False, default="BDT", server_default="BDT")
    is_test: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    confirmation_status: Mapped[str] = mapped_column(String(24), nullable=False)
    receipt_number: Mapped[str | None] = mapped_column(String(40), unique=True)
    receipt_issued_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    reconciled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class InvoiceAdjustment(Base):
    refund_amount: Mapped[Decimal] = mapped_column(MONEY,server_default="0")
    refund_method: Mapped[str | None] = mapped_column(String(20))
    __tablename__ = "invoice_adjustments"
    __table_args__ = (
        CheckConstraint("amount > 0", name="ck_invoice_adjustments_positive_amount"),
        CheckConstraint("currency = 'BDT'", name="ck_invoice_adjustments_currency"),
        CheckConstraint(
            "adjustment_type IN ('refund', 'credit_note')",
            name="ck_invoice_adjustments_type",
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    invoice_id: Mapped[int] = mapped_column(ForeignKey("invoices.id"), nullable=False, index=True)
    supplier_order_id: Mapped[int] = mapped_column(ForeignKey("orders.id"), nullable=False, index=True)
    return_case_id: Mapped[int] = mapped_column(
        ForeignKey("retailer_return_cases.id"), unique=True, nullable=False
    )
    adjustment_type: Mapped[str] = mapped_column(String(24), nullable=False)
    return_settlement_reference: Mapped[str | None] = mapped_column(String(350))
    amount: Mapped[Decimal] = mapped_column(MONEY, nullable=False)
    currency: Mapped[str] = mapped_column(String(3), nullable=False, default="BDT", server_default="BDT")
    applied_by_id: Mapped[int] = mapped_column(ForeignKey("businesses.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

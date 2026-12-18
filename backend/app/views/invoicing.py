from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

InvoiceStatus = Literal["unpaid", "partially_paid", "paid", "overpaid"]
ConfirmationStatus = Literal["pending", "verified", "test_confirmed", "failed", "reversed"]
PaymentId = Annotated[int, Field(strict=True, gt=0, le=2_147_483_647)]


class InvoiceGenerateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")



class InvoiceAdjustmentCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    return_case_id: int = Field(strict=True, gt=0, le=2_147_483_647)


class ReconcilePaymentsRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    payment_record_ids: list[PaymentId] = Field(default_factory=list, max_length=100)


class InvoiceItemView(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    order_item_id: int
    receipt_id: int
    product_id: int
    is_replacement: bool
    product_name: str
    pack_label: str
    pack_size: int
    received_units: int
    list_pack_price: Decimal
    unit_pack_price: Decimal
    offer_code: str | None
    offer_label: str | None
    offer_percent: Decimal | None
    gross_amount: Decimal
    discount_amount: Decimal
    line_total: Decimal


class InvoiceAdjustmentView(BaseModel):
    refund_amount: Decimal = Decimal(0)
    refund_method: str | None = None
    model_config = ConfigDict(from_attributes=True)

    id: int
    invoice_id: int
    supplier_order_id: int
    return_case_id: int
    adjustment_type: Literal["refund", "credit_note"]
    return_settlement_reference: str | None
    amount: Decimal
    currency: str
    created_at: datetime


class PaymentRecordSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    invoice_id: int | None
    supplier_order_id: int | None
    payment_reference: str
    provider: str
    payment_phase: Literal["advance", "balance", "instalment", "full"]
    amount: Decimal
    currency: str
    is_test: bool
    confirmation_status: ConfirmationStatus
    receipt_number: str | None
    receipt_issued_at: datetime | None
    reconciled_at: datetime | None
    confirmed_at: datetime | None
    created_at: datetime


class InvoiceView(BaseModel):
    invoice_id: int
    invoice_number: str
    supplier_order_id: int
    retailer_id: int
    supplier_id: int
    retailer_name: str
    retailer_address: str | None
    retailer_area: str | None
    supplier_name: str
    supplier_address: str | None
    supplier_tin: str | None
    currency: str
    gross_amount: Decimal
    discount_amount: Decimal
    subtotal_amount: Decimal
    adjustment_total: Decimal
    shortage_refund: Decimal = Decimal("0")
    quantity_correction_total: Decimal
    net_total: Decimal
    verified_paid: Decimal
    paid_amount: Decimal
    balance_due: Decimal
    status: InvoiceStatus
    due_date: date | None
    issued_at: datetime
    updated_at: datetime
    items: list[InvoiceItemView]
    adjustments: list[InvoiceAdjustmentView]
    payments: list[PaymentRecordSummary]


class InvoicePage(BaseModel):
    items: list[InvoiceView]
    page: int
    page_size: int
    total: int


class InstalmentReceiptView(BaseModel):
    receipt_number: str
    receipt_issued_at: datetime
    payment_id: int
    invoice_id: int
    invoice_number: str
    supplier_order_id: int
    payment_reference: str
    provider: str
    payment_phase: str
    amount: Decimal
    currency: str
    confirmed_at: datetime | None
    cumulative_paid: Decimal
    invoice_net_total: Decimal
    remaining_balance: Decimal
    instalment_index: int
    total_verified_instalments: int

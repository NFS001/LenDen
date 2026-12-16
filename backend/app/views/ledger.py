from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from pydantic import (
    AwareDatetime,
    BaseModel,
    EmailStr,
    Field,
    SecretStr,
    StringConstraints,
    model_validator,
)

from app.views.common import FromDatabase, Id, Input
from app.views.complaints import ComplaintView

Units = Annotated[int, Field(strict=True, ge=0, le=2147483647)]
Evidence = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=3, max_length=1000, pattern=r"^[^\x00]+$")
]
Observation = Literal[
    "correct", "shortage", "incorrect", "damaged", "substitution", "unclear", "refusal_witnessed"
]
Reason = Literal["accepted", "missing", "incorrect", "damaged", "price_dispute", "refused_receipt"]


class AgentAccount(Input):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=120)]
    email: EmailStr
    password: SecretStr = Field(min_length=12, max_length=256)


class AgentView(FromDatabase):
    id: int
    name: str


class Assignment(Input):
    agent_id: Id


class WitnessLine(Input):
    allocation_id: Id
    delivered: Units
    correct: Units
    observation: Observation


class Witness(Input):
    present: Literal[True]
    evidence: Evidence
    lines: Annotated[list[WitnessLine], Field(min_length=1, max_length=200)]


class ReceiptLine(Input):
    allocation_id: Id
    accepted: Units
    reason: Reason


class Receipt(Input):
    evidence: Evidence
    lines: Annotated[list[ReceiptLine], Field(min_length=1, max_length=200)]


class ReportInput(Input):
    description: Evidence
    evidence: Evidence


class Decision(Input):
    approve: bool = Field(strict=True)
    reason: Evidence


class ManualPayment(Input):
    amount: Annotated[Decimal, Field(gt=0, max_digits=16, decimal_places=2)]
    reference: Annotated[
        str,
        StringConstraints(
            strip_whitespace=True, min_length=3, max_length=120, pattern=r"^[A-Za-z0-9._/-]+$"
        ),
    ]
    evidence: Evidence


class CorrectionInput(Input):
    request_id: UUID
    kind: Literal["accepted_units", "void_payment", "payment_time", "overturn_report"]
    reason: Evidence
    allocation_id: Id | None = None
    new_units: Units | None = None
    payment_id: Id | None = None
    payment_at: AwareDatetime | None = None
    report_id: Id | None = None

    @model_validator(mode="after")
    def check_target(self):
        expected = {
            "accepted_units": {"allocation_id", "new_units"},
            "void_payment": {"payment_id"},
            "payment_time": {"payment_id", "payment_at"},
            "overturn_report": {"report_id"},
        }[self.kind]
        targets = {
            name
            for name in ("allocation_id", "new_units", "payment_id", "payment_at", "report_id")
            if getattr(self, name) is not None
        }
        if targets != expected:
            raise ValueError("Provide exactly the target fields for this correction kind.")
        return self


class InspectionItem(BaseModel):
    allocation_id: int
    order_item_id: int
    product_id: int
    replacement: bool
    requested_packs: int
    pack_size: int
    unit_pack_price: Decimal
    expected_units: int
    proof_units: int
    delivered: int | None
    correct: int | None
    accepted: int | None
    billable: int
    disputed: int
    missing: int | None
    unacceptable: int | None
    observation: str | None
    retailer_reason: str | None


class InspectionView(BaseModel):
    order_id: int
    stop_id: int
    retailer_id: int
    supplier_id: int
    agent_id: int | None
    assigned_at: datetime
    witnessed_at: datetime | None
    confirmed_at: datetime | None
    witness_evidence: str | None
    retailer_evidence: str | None
    status: str
    lines: list[InspectionItem]


class CreditEntry(BaseModel):
    refunded: Decimal = Decimal(0)
    cash_paid: Decimal = Decimal(0)
    simulation_paid: Decimal = Decimal(0)
    invoice_id: int
    invoice_number: str
    order_id: int
    retailer_id: int
    supplier_id: int
    currency: str
    issued_at: datetime
    original_deadline: datetime | None
    next_unpaid_deadline: datetime | None
    total: Decimal
    verified_paid: Decimal
    outstanding: Decimal
    overdue_amount: Decimal
    disputed_amount: Decimal
    credit_due: Decimal
    historical_late: bool
    overdue_days: int
    status: str
    inspection_verified: bool


class LedgerPage(BaseModel):
    items: list[CreditEntry]
    total: int
    total_outstanding: Decimal
    outstanding_by_partner: dict[int, Decimal]


class CorrectionView(FromDatabase):
    id: int
    order_id: int
    requester_id: int
    request_id: UUID
    kind: str
    reason: str
    status: str
    payment_id: int | None
    payment_at: datetime | None
    allocation_id: int | None
    previous_units: int | None
    new_units: int | None
    report_id: int | None
    resolved_by: int | None
    decision_reason: str | None
    amount_change: Decimal | None
    due_date: date | None
    created_at: datetime
    resolved_at: datetime | None


class ReportView(BaseModel):
    complaint_id: int
    reporter_id: int
    accused_id: int
    category: str
    evidence: str
    complaint: ComplaintView
    inspection: InspectionView

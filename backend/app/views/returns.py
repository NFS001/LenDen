from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, computed_field
from app.core.environment import registration_mode

Quantity = Annotated[int, Field(strict=True, gt=0, le=2147483647)]
Description = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=350, pattern=r"^[^\x00]+$")]
Remedy = Literal["replacement", "refund", "credit_note"]


class ReceiptInput(BaseModel):
    product_id: Quantity
    units: Quantity


class ReturnInput(BaseModel):
    request_id: UUID
    receipt_id: Quantity
    quantity: Quantity
    reason: Description
    remedy: Remedy
    damage_id: Quantity | None = None


class Review(BaseModel):
    decision: Literal["approve", "reject"]
    reason: Description
    remedy: Remedy | None = None


class Settlement(BaseModel):
    method: Literal["Cash","bKash","Nagad","Rocket","Visa","Mastercard"] | None = None
    reference: Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=350, pattern=r"^[^\x00]+$")]


from datetime import datetime


class ReturnView(BaseModel):
    refund_received_at: datetime | None = None
    model_config = ConfigDict(from_attributes=True)
    id: int
    receipt_id: int
    product_id: int
    product_name: str
    line_id: int
    order_id: int
    quantity: int
    reason: str
    requested_remedy: Remedy
    remedy: Remedy
    damage_id: int | None
    status: str
    decision_reason: str | None
    reference: str | None
    adjustable_invoice: int | None = None
    adjusted: bool = False
    refund_method: str | None = None
    refund_amount: Decimal | None = None

    @computed_field
    @property
    def settlement_mode(self) -> str | None:
        return registration_mode() if self.reference else None

from datetime import date, datetime, timezone
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, field_serializer

from app.views.supplier_catalogue import Count, Positive, label


class DeliveryProgress(BaseModel):
    stage: Literal["on_route", "arrived"]


class DeliveredLine(BaseModel):
    model_config = ConfigDict(extra="forbid")
    line_id: Positive
    product_id: Positive
    units: Count


class ProofLines(BaseModel):
    model_config = ConfigDict(extra="forbid")
    recipient: Annotated[str, label(120)]
    quantities: list[DeliveredLine] = Field(min_length=1)


class ProofInput(ProofLines):
    otp: str = Field(default="", max_length=6)


class ProofView(ProofLines):
    model_config = ConfigDict(from_attributes=True)
    driver_reference: str
    delivered_at: datetime

    @field_serializer("delivered_at")
    def utc_delivery_time(self, value):
        return value.astimezone(timezone.utc)


class DeliveryView(BaseModel):
    issue_id: int | None = None
    receipt_state: str
    order_id: int
    stage: str
    proof: ProofView | None


class DriverLogin(BaseModel):
    model_config = ConfigDict(extra="forbid")
    phone: str = Field(max_length=32)
    password: str = Field(min_length=1, max_length=256)


class DriverAllocatedLine(BaseModel):
    line_id: int
    product_id: int
    product_name: str
    pack_label: str
    allocated_units: int


class DriverStopDetail(BaseModel):
    cash_to_collect: str | None = None
    order_id: int
    sequence: int
    priority: bool
    packs: int
    latitude: float
    longitude: float
    retailer_name: str
    retailer_address: str | None
    retailer_phone: str | None
    order_status: str
    delivery_stage: str
    receipt_state: str
    allocated_items: list[DriverAllocatedLine]
    proof: ProofView | None


class DriverAssignmentView(BaseModel):
    routing_method: str
    plan_id: int
    driver_reference: str
    delivery_date: date
    area: str
    capacity_packs: int
    stops: list[DriverStopDetail]

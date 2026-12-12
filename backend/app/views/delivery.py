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


class ProofInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    recipient: Annotated[str, label(120)]
    quantities: list[DeliveredLine] = Field(min_length=1)


class ProofView(ProofInput):
    model_config = ConfigDict(from_attributes=True)
    driver_reference: str
    delivered_at: datetime

    @field_serializer("delivered_at")
    def utc_delivery_time(self, value):
        return value.astimezone(timezone.utc)


class DeliveryView(BaseModel):
    order_id: int
    stage: str
    proof: ProofView | None


class DriverOtpLogin(BaseModel):
    model_config = ConfigDict(extra="forbid")
    plan_id: Positive
    otp: Annotated[str, Field(pattern=r"^\d{6}$")]


class DriverOtpIssued(BaseModel):
    plan_id: int
    driver_reference: str
    otp: str
    expires_at: datetime


class DriverAllocatedLine(BaseModel):
    line_id: int
    product_id: int
    product_name: str
    pack_label: str
    allocated_units: int


class DriverStopDetail(BaseModel):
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
    allocated_items: list[DriverAllocatedLine]
    proof: ProofView | None


class DriverAssignmentView(BaseModel):
    plan_id: int
    driver_reference: str
    delivery_date: date
    area: str
    capacity_packs: int
    start_lat: float
    start_lng: float
    stops: list[DriverStopDetail]

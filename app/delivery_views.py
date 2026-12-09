from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

from app.supplier_catalogue_views import Count, Positive, label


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


class DeliveryView(BaseModel):
    order_id: int
    stage: str
    proof: ProofView | None

from datetime import date
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field

from app.views.supplier_catalogue import Positive, label

Latitude = Annotated[float, Field(ge=-90, le=90)]
Longitude = Annotated[float, Field(ge=-180, le=180)]


class EntrancePin(BaseModel):
    latitude: Latitude
    longitude: Longitude


class StopInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    order_id: Positive
    latitude: Latitude | None = None
    longitude: Longitude | None = None
    priority: bool = False


class PlanFields(BaseModel):
    driver_id: Positive | None = None
    model_config = ConfigDict(extra="forbid")
    delivery_date: date
    area: Annotated[str, label(140)]
    capacity_packs: Positive


class PlanInput(PlanFields):
    driver_id: Positive
    stops: list[StopInput] = Field(min_length=1, max_length=100)


class SequenceInput(BaseModel):
    order_ids: list[Positive] = Field(min_length=1, max_length=100)


class DriverInput(BaseModel):
    driver_id: Positive


class StopResult(StopInput):
    latitude: Latitude
    longitude: Longitude
    model_config = ConfigDict(from_attributes=True)
    id: int
    packs: int
    sequence: int
    retailer_name: str | None = None
    delivered: bool = False


class PlanResult(PlanFields):
    driver_reference: str
    notification: str | None = None
    estimated_km: float = 0
    routing_method: str
    model_config = ConfigDict(from_attributes=True)
    id: int
    stops: list[StopResult]

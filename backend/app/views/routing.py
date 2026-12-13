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
    model_config = ConfigDict(extra="forbid")
    driver_reference: Annotated[str, label(100)]
    delivery_date: date
    area: Annotated[str, label(140)]
    capacity_packs: Positive
    start_lat: Latitude
    start_lng: Longitude


class PlanInput(PlanFields):
    start_lat: Latitude | None = None
    start_lng: Longitude | None = None
    stops: list[StopInput] = Field(min_length=1, max_length=100)


class SequenceInput(BaseModel):
    order_ids: list[Positive] = Field(min_length=1, max_length=100)


class DriverInput(BaseModel):
    driver_reference: Annotated[str, label(100)]


class StopResult(StopInput):
    latitude: Latitude
    longitude: Longitude
    model_config = ConfigDict(from_attributes=True)
    id: int
    packs: int
    sequence: int


class PlanResult(PlanFields):
    routing_method: str
    model_config = ConfigDict(from_attributes=True)
    id: int
    stops: list[StopResult]

from datetime import date
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field

from app.supplier_catalogue_views import Positive, label

Latitude = Annotated[float, Field(ge=-90, le=90)]
Longitude = Annotated[float, Field(ge=-180, le=180)]


class StopInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    order_id: Positive
    latitude: Latitude
    longitude: Longitude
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
    stops: list[StopInput] = Field(min_length=1, max_length=100)


class SequenceInput(BaseModel):
    order_ids: list[Positive] = Field(min_length=1, max_length=100)


class DriverInput(BaseModel):
    driver_reference: Annotated[str, label(100)]


class StopResult(StopInput):
    model_config = ConfigDict(from_attributes=True)
    id: int
    packs: int
    sequence: int


class PlanResult(PlanFields):
    model_config = ConfigDict(from_attributes=True)
    id: int
    stops: list[StopResult]

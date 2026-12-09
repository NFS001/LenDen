from pydantic import BaseModel
from datetime import date
from typing import Optional

class RouteCreate(BaseModel):
    route_name: str
    driver_id: int
    route_date: date
    start_lat: float
    start_lng: float

class StopCreate(BaseModel):
    route_id: int
    shop_name: str
    latitude: float
    longitude: float
    priority_level: str = "NORMAL"  # HIGH | NORMAL
    memo_notes: Optional[str] = None

class StopStatusUpdate(BaseModel):
    visit_status: str  # PENDING | VISITED | SKIPPED
    memo_notes: Optional[str] = None
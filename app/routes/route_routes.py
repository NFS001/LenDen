from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session
from app.config.database import get_db
from app.schemas.route_schema import RouteCreate, StopCreate, StopStatusUpdate
from app.controllers.route_controller import RouteController

router = APIRouter(prefix="/api/routes", tags=["Feature 2: Intelligent Delivery Route Planning"])

@router.post("/", status_code=201)
def create_route(payload: RouteCreate, db: Session = Depends(get_db)):
    return RouteController.create_route(db, payload)

@router.get("/{route_id}")
def get_route_plan(route_id: int, db: Session = Depends(get_db)):
    return RouteController.get_route_with_stops(db, route_id)

@router.post("/stops", status_code=201)
def add_stop(payload: StopCreate, db: Session = Depends(get_db)):
    return RouteController.add_stop_to_route(db, payload)

@router.post("/{route_id}/optimize")
def optimize_route(route_id: int, db: Session = Depends(get_db)):
    return RouteController.optimize_route_sequence(db, route_id)

@router.put("/stops/{stop_id}")
def update_stop(stop_id: int, payload: StopStatusUpdate, db: Session = Depends(get_db)):
    return RouteController.update_stop_status(db, stop_id, payload)
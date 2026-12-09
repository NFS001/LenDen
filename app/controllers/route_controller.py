import math
from sqlalchemy.orm import Session
from fastapi import HTTPException
from app.models.route_model import DeliveryRoute, RouteStop
from app.schemas.route_schema import RouteCreate, StopCreate, StopStatusUpdate

class RouteController:

    @staticmethod
    def _haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
        r = 6371.0
        phi1, phi2 = math.radians(lat1), math.radians(lat2)
        dphi = math.radians(lat2 - lat1)
        dlambda = math.radians(lon2 - lon1)
        a = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2) ** 2
        return 2 * r * math.atan2(math.sqrt(a), math.sqrt(1 - a))

    @staticmethod
    def create_route(db: Session, data: RouteCreate):
        route = DeliveryRoute(**data.model_dump())
        db.add(route)
        db.commit()
        db.refresh(route)
        return route

    @staticmethod
    def get_route_with_stops(db: Session, route_id: int):
        route = db.query(DeliveryRoute).filter(DeliveryRoute.route_id == route_id).first()
        if not route:
            raise HTTPException(status_code=404, detail="Route not found")
        stops = (
            db.query(RouteStop)
            .filter(RouteStop.route_id == route_id)
            .order_by(RouteStop.stop_sequence.asc())
            .all()
        )
        return {"route": route, "stops": stops}

    @staticmethod
    def add_stop_to_route(db: Session, data: StopCreate):
        route = db.query(DeliveryRoute).filter(DeliveryRoute.route_id == data.route_id).first()
        if not route:
            raise HTTPException(status_code=404, detail="Route not found")

        existing_count = db.query(RouteStop).filter(RouteStop.route_id == data.route_id).count()
        stop = RouteStop(**data.model_dump(), stop_sequence=existing_count + 1)
        db.add(stop)
        db.commit()
        db.refresh(stop)
        return stop

    @staticmethod
    def optimize_route_sequence(db: Session, route_id: int):
        route = db.query(DeliveryRoute).filter(DeliveryRoute.route_id == route_id).first()
        if not route:
            raise HTTPException(status_code=404, detail="Route not found")

        stops = db.query(RouteStop).filter(RouteStop.route_id == route_id).all()
        if not stops:
            return {"message": "No stops available to optimize", "stops": []}

        high_priority = [s for s in stops if s.priority_level == "HIGH"]
        normal_priority = [s for s in stops if s.priority_level != "HIGH"]

        ordered_stops = []
        curr_lat, curr_lng = float(route.start_lat), float(route.start_lng)

        for group in (high_priority, normal_priority):
            unvisited = list(group)
            while unvisited:
                nearest = min(
                    unvisited,
                    key=lambda s: RouteController._haversine_km(curr_lat, curr_lng, float(s.latitude), float(s.longitude)),
                )
                ordered_stops.append(nearest)
                curr_lat, curr_lng = float(nearest.latitude), float(nearest.longitude)
                unvisited.remove(nearest)

        for idx, stop in enumerate(ordered_stops, start=1):
            stop.stop_sequence = idx

        db.commit()
        return {
            "route_id": route_id,
            "message": "Route sequence intelligently optimized by priority and proximity",
            "optimized_stops": ordered_stops,
        }

    @staticmethod
    def update_stop_status(db: Session, stop_id: int, data: StopStatusUpdate):
        stop = db.query(RouteStop).filter(RouteStop.stop_id == stop_id).first()
        if not stop:
            raise HTTPException(status_code=404, detail="Stop not found")
        stop.visit_status = data.visit_status
        if data.memo_notes is not None:
            stop.memo_notes = data.memo_notes
        db.commit()
        db.refresh(stop)
        return stop
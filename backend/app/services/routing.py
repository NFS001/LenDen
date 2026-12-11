import json
import os
from math import asin, cos, isfinite, radians, sin, sqrt
from urllib.error import URLError
from urllib.request import urlopen

from app.views.routing import PlanResult


def distance(lat, lng, stop):
    start = radians(lat)
    end = radians(stop.latitude)
    delta = radians(stop.longitude - lng)
    value = sin((end - start) / 2) ** 2 + cos(start) * cos(end) * sin(delta / 2) ** 2
    return 12742 * asin(sqrt(min(1, value)))


def travel_times(plan):
    origin = os.getenv("OSRM_BASE_URL", "").rstrip("/")
    if not origin:
        return None
    points = [(plan.start_lng, plan.start_lat)] + [(s.longitude, s.latitude) for s in plan.stops]
    coordinates = ";".join(f"{lng},{lat}" for lng, lat in points)
    try:
        with urlopen(f"{origin}/table/v1/driving/{coordinates}?annotations=duration", timeout=4) as response:
            payload = json.load(response)
        matrix = payload["durations"]
        if payload["code"] == "Ok" and len(matrix) == len(points) and all(
            len(row) == len(points) and all(isinstance(t, (float, int)) and isfinite(t) and t >= 0 for t in row)
            for row in matrix
        ):
            return matrix
    except (OSError, URLError, ValueError, TypeError, KeyError):
        pass
    return None


def optimize(plan):
    remaining = list(plan.stops)
    durations = travel_times(plan)
    plan.routing_method = "road_times" if durations else "estimated_distance"
    indices = {stop.order_id: idx for idx, stop in enumerate(remaining, start=1)}
    previous = 0
    lat, lng = plan.start_lat, plan.start_lng
    for position in range(1, len(remaining) + 1):
        def cost(item):
            duration = durations[previous][indices[item.order_id]] if durations else distance(lat, lng, item)
            return (not item.priority, duration, item.order_id)
        stop = min(remaining, key=cost)
        previous = indices[stop.order_id]
        stop.sequence = position
        remaining.remove(stop)
        lat, lng = stop.latitude, stop.longitude


def result(plan):
    response = PlanResult.model_validate(plan)
    response.stops.sort(key=lambda stop: stop.sequence)
    return response

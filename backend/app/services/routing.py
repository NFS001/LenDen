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
    points = [(s.longitude, s.latitude) for s in plan.stops]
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


def ordered(stops, matrix=None):
    """Open path, with priority shops first. Try each valid start without a depot."""
    if len(stops) < 2:
        return stops
    costs = matrix or [[distance(a.latitude, a.longitude, b) for b in stops] for a in stops]
    keys = sorted(range(len(stops)), key=lambda i: (not stops[i].priority, stops[i].order_id))
    def nearest(start):
        route = [start]
        todo = set(keys) - {start}
        while todo:
            i = min(todo, key=lambda j: (not stops[j].priority, costs[route[-1]][j], stops[j].order_id))
            todo.remove(i)
            route.append(i)
        return route

    # Include the current priority-preserving order so an optimization never worsens its cost.
    def score(path):
        return (sum(costs[i][j] for i,j in zip(path, path[1:])), [stops[i].order_id for i in path])
    candidates = [sorted(range(len(stops)), key=lambda i: not stops[i].priority)]
    candidates.extend(nearest(i) for i in keys if stops[i].priority == stops[keys[0]].priority)
    return [stops[i] for i in min(candidates, key=score)]


def optimize(plan):
    matrix = travel_times(plan) if len(plan.stops)>1 else None
    plan.routing_method = "road_times" if matrix else "estimated_distance"
    for position, stop in enumerate(ordered(plan.stops, matrix), 1):
        stop.sequence = position
        if position == 1:
            plan.start_lat, plan.start_lng = stop.latitude, stop.longitude


def result(plan):
    response = PlanResult.model_validate(plan)
    response.stops.sort(key=lambda stop: stop.sequence)
    response.estimated_km = round(sum(distance(a.latitude, a.longitude, b)
        for a,b in zip(response.stops, response.stops[1:])), 2)
    return response

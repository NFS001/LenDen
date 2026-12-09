from math import asin, cos, radians, sin, sqrt

from app.views.routing import PlanResult


def distance(lat, lng, stop):
    start = radians(lat)
    end = radians(stop.latitude)
    delta = radians(stop.longitude - lng)
    value = sin((end - start) / 2) ** 2 + cos(start) * cos(end) * sin(delta / 2) ** 2
    return 12742 * asin(sqrt(min(1, value)))


def optimize(plan):
    remaining = list(plan.stops)
    lat, lng = plan.start_lat, plan.start_lng
    for position in range(1, len(remaining) + 1):
        stop = min(remaining, key=lambda item: (not item.priority, distance(lat, lng, item), item.order_id))
        stop.sequence = position
        remaining.remove(stop)
        lat, lng = stop.latitude, stop.longitude


def result(plan):
    response = PlanResult.model_validate(plan)
    response.stops.sort(key=lambda stop: stop.sequence)
    return response

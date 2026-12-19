from datetime import datetime, timezone, timedelta
from types import SimpleNamespace

from fastapi import HTTPException
from sqlalchemy import select

from app.core.environment import registration_mode
from app.models.core import Order
from app.models.routing import DeliveryPlan, FleetDriver, DeliveryStop
from app.services.routing import distance, ordered


def today():
    return datetime.now(timezone(timedelta(hours=6))).date()


def reserve(session, supplier_id, driver_id, day, packs, plan_id=None):
    driver = session.scalar(select(FleetDriver).filter_by(id=driver_id, supplier_id=supplier_id,
                            status="approved", suspended=False).with_for_update())
    if not driver or not driver.password_hash or (driver.is_sample and registration_mode() != "demo"):
        raise HTTPException(404, "Approved driver not found.")
    if not driver.available or driver.expires < max(day, today()) or day < today():
        raise HTTPException(409, "Driver unavailable or licence expired for this date.")
    if packs > driver.capacity:
        raise HTTPException(422, "Vehicle capacity exceeded.")
    # A legacy completed route can still occupy the unique day reservation.
    previous = session.scalar(select(DeliveryPlan).filter_by(driver_id=driver.id, delivery_date=day)
                              .where(DeliveryPlan.id != plan_id).with_for_update())
    if previous:
        if not previous.stops or session.scalar(select(Order.id).join(DeliveryStop, DeliveryStop.order_id == Order.id)
                .where(DeliveryStop.plan_id == previous.id, Order.delivery_stage != "delivered_in_inspection")):
            raise HTTPException(409, "Driver already booked for this date.")
        previous.completed_driver_id, previous.driver_id = driver.id, None
        previous.driver_position = None
        session.flush()
    return driver


def fleet_snapshot(session, supplier, orders):
    rows = session.scalars(select(FleetDriver).filter_by(supplier_id=supplier.id).order_by(FleetDriver.id)).all()
    if registration_mode() != "demo":
        rows = [d for d in rows if not d.is_sample]
    busy = {}
    active = {}
    for plan, stop, stage in session.execute(select(DeliveryPlan, DeliveryStop, Order.delivery_stage)
            .join(DeliveryStop, DeliveryStop.plan_id == DeliveryPlan.id)
            .join(Order, Order.id == DeliveryStop.order_id)
            .where(DeliveryPlan.supplier_id == supplier.id, DeliveryPlan.driver_id.is_not(None),
                   Order.delivery_stage != "delivered_in_inspection")
            .order_by(DeliveryPlan.delivery_date, DeliveryStop.sequence)):
        key = plan.driver_id
        if plan.delivery_date not in busy.setdefault(key, []):
            busy[key].append(plan.delivery_date)
        if stage in ("on_route", "arrived"):
            position = plan.driver_position or {}
            fresh = (position.get("order") == stop.order_id and
                     datetime.now(timezone.utc).timestamp() - position.get("at", 0) < 60)
            active[key] = dict(stage=stage, area=plan.area, order=stop.order_id,
                               position=position if fresh else None)
    drivers = [dict(id=d.id, name=d.name or ("•••• " + d.phone[-4:]), vehicle=d.vehicle, plate=d.plate,
                    status=d.status, available=not d.suspended and d.available and bool(d.password_hash), activation=not d.password_hash,
                    phone=d.phone[3:] if d.is_sample else None, capacity=d.capacity, expires=d.expires,
                    active=active.get(d.id), reason=d.reason, sample=d.is_sample, booked=busy.get(d.id, [])) for d in rows]
    routes = suggest(orders, drivers)
    return {"drivers": drivers, "routes": routes, "today": today()}


def suggest(orders, drivers):
    # Greedy daily batches. Each stop must be within 5 km of the first shop.
    remaining = [SimpleNamespace(**o) for o in orders if o["latitude"] is not None and
                 o["longitude"] is not None and o["expected_delivery"] >= today()]
    remaining.sort(key=lambda o: (o.expected_delivery, o.order_id))
    reserved = set()
    routes = []
    while remaining:
        first = remaining.pop(0)
        day = first.expected_delivery
        choices = [d for d in drivers if d["status"] == "approved" and d["available"]
                   and d["expires"] >= day and day not in d["booked"] and (d["id"], day) not in reserved
                   and d["capacity"] >= first.packs]
        if not choices:
            continue
        limit = max(d["capacity"] for d in choices)
        nearby = [o for o in remaining if o.expected_delivery == day and
                  o.area.casefold() == first.area.casefold() and distance(first.latitude, first.longitude, o) <= 5]
        stops, packs = [first], first.packs
        while nearby and len(stops) < 100:
            prev = stops[-1]
            fits = [o for o in nearby if o.packs + packs <= limit]
            if not fits:
                break
            nxt = min(fits, key=lambda o: (distance(prev.latitude, prev.longitude, o), o.order_id))
            stops.append(nxt)
            packs += nxt.packs
            nearby.remove(nxt)
            remaining.remove(nxt)
        driver = min((d for d in choices if d["capacity"] >= packs), key=lambda d: (d["capacity"], d["id"]))
        reserved.add((driver["id"], day))
        for stop in stops:
            stop.priority = False
        stops = ordered(stops)
        km = sum(distance(a.latitude, a.longitude, b) for a,b in zip(stops, stops[1:]))
        routes.append(dict(driver_id=driver["id"], area=first.area, date=day, packs=packs,
                           estimated_km=round(km, 1), order_ids=[o.order_id for o in stops]))
    return routes

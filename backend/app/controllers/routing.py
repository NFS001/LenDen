from datetime import datetime, timezone

from app.core.environment import registration_mode
from app.services.verification import send_sms
from fastapi import APIRouter, HTTPException, Query

from app.services.places import find_places
from sqlalchemy import select

from app.core.auth import Database, Retailer, Supplier
from app.models.core import Business, Order, OrderItem, Product, StockAllocation
from app.models.routing import DeliveryPlan, DeliveryStop
from app.services.catalogue import PageNumber, PageSize, PathID
from app.services.fleet import fleet_snapshot, reserve
from app.services.routing import optimize, result
from app.views.routing import DriverInput, EntrancePin, PlanInput, PlanResult, SequenceInput

router = APIRouter(prefix="/supplier/delivery-plans", tags=["Supplier delivery planning"])


location_router = APIRouter(tags=["Shop location"])


@location_router.get("/locations/search")
def search_locations(q: str = Query(min_length=3, max_length=120)):
    return find_places(q)


@location_router.get("/retailer/shop-entrance", response_model=EntrancePin)
def get_entrance(retailer: Retailer):
    if retailer.entrance_lat is None or retailer.entrance_lng is None:
        raise HTTPException(404, "Shop entrance location has not been set.")
    return EntrancePin(latitude=retailer.entrance_lat, longitude=retailer.entrance_lng)


@location_router.put("/retailer/shop-entrance")
def save_entrance(data: EntrancePin, session: Database, retailer: Retailer):
    retailer.entrance_lat = data.latitude
    retailer.entrance_lng = data.longitude
    session.commit()
    return data


def describe(session, plan):
    response = result(plan)
    response.driver_id = plan.driver_id or plan.completed_driver_id
    shops = {row.id: row for row in session.execute(select(Order.id, Business.name, Order.delivery_stage).join(
        Business, Business.id == Order.retailer_id).where(Order.id.in_([stop.order_id for stop in plan.stops])))}
    for stop in response.stops:
        if shop := shops.get(stop.order_id):
            stop.retailer_name = shop.name
            stop.delivered = shop.delivery_stage == "delivered_in_inspection"
    return response


def publish(session, plan, driver):
    # The driver's unread route is committed before attempting external notification.
    plan.assigned_at = datetime.now(timezone.utc)
    plan.seen_at = None
    session.commit()
    response = describe(session, plan)
    response.notification = "in_app"
    if registration_mode() == "production":
        try:
            send_sms(driver.phone, f"LenDen route assigned for {plan.delivery_date}. Sign in to see your stops.")
            response.notification = "sent"
        except (HTTPException, OSError, RuntimeError):
            response.notification = "sms_failed"
    return response


def owned_plan(session, supplier, plan_id, lock=False):
    query = select(DeliveryPlan).filter_by(id=plan_id, supplier_id=supplier.id)
    plan = session.scalar(query.with_for_update() if lock else query)
    if plan is None:
        raise HTTPException(404, "Delivery plan not found")
    return plan


@router.get("", response_model=list[PlanResult])
def list_plans(session: Database, supplier: Supplier, page: PageNumber = 1, page_size: PageSize = 20):
    plans = session.scalars(select(DeliveryPlan).filter_by(supplier_id=supplier.id).order_by(DeliveryPlan.id.desc())
                            .offset((page - 1) * page_size).limit(page_size))
    return [describe(session, plan) for plan in plans]


def awaiting_payment(session, order):
    if order.payment_method not in ("online", "advance_credit", "advance_cod"):
        return False
    from app.controllers.demo_payments import summary
    payment = summary(session, order)
    return payment["paid"] < payment["target"]


@router.get("/eligible-orders")
def eligible_orders(session: Database, supplier: Supplier):
    planned_order_ids = select(DeliveryStop.order_id)
    orders = session.scalars(
        select(Order)
        .where(
            Order.supplier_id == supplier.id,
            Order.status.in_(("accepted", "partially_fulfilled")),
            Order.delivery_stage == "not_dispatched",
            Order.expected_delivery.is_not(None),
            ~Order.id.in_(planned_order_ids),
        )
        .order_by(Order.expected_delivery, Order.id)
    ).all()
    if not orders:
        return []
    order_ids = [order.id for order in orders]
    alloc_rows = session.execute(
        select(OrderItem.order_id, StockAllocation.packs, Product.service_area)
        .join(StockAllocation, StockAllocation.item_id == OrderItem.id)
        .join(Product, Product.id == StockAllocation.product_id)
        .where(OrderItem.order_id.in_(order_ids))
    ).all()
    pack_totals = dict.fromkeys(order_ids, 0)
    product_areas: dict[int, set[str]] = {oid: set() for oid in order_ids}
    for oid, packs, area in alloc_rows:
        pack_totals[oid] += packs
        if area:
            product_areas[oid].add(area.strip())
    result_rows = []
    for order in orders:
        if not pack_totals[order.id] or awaiting_payment(session, order):
            continue
        retailer = session.get(Business, order.retailer_id)
        area = retailer.area.strip() if retailer and retailer.area else next(iter(product_areas[order.id]), "Dhaka")
        result_rows.append(
            {
                "order_id": order.id,
                "status": order.status,
                "expected_delivery": order.expected_delivery,
                "packs": pack_totals[order.id],
                "area": area,
                "retailer_id": order.retailer_id,
                "retailer_name": retailer.name if retailer else f"Retailer #{order.retailer_id}",
                "retailer_address": retailer.address if retailer else None,
                "latitude": retailer.entrance_lat,
                "longitude": retailer.entrance_lng,
            }
        )
    return result_rows


@router.get("/suggestions")
def suggestions(session: Database, supplier: Supplier):
    return fleet_snapshot(session, supplier, eligible_orders(session, supplier))


@router.get("/{plan_id}", response_model=PlanResult)
def read_plan(plan_id: PathID, session: Database, supplier: Supplier):
    return describe(session, owned_plan(session, supplier, plan_id))


@router.post("", response_model=PlanResult, status_code=201)
def create_plan(data: PlanInput, session: Database, supplier: Supplier):
    requested = {stop.order_id: stop for stop in data.stops}
    if len(requested) != len(data.stops):
        raise HTTPException(422, "Include each order once")
    orders = list(session.scalars(select(Order).where(
        Order.id.in_(requested), Order.supplier_id == supplier.id
    ).order_by(Order.id).with_for_update()))
    if len(orders) != len(requested):
        raise HTTPException(404, "Order not found")
    if session.scalar(select(DeliveryStop.id).where(DeliveryStop.order_id.in_(requested)).limit(1)):
        raise HTTPException(409, "An order already belongs to a delivery plan")

    allocation_rows = session.execute(select(OrderItem.order_id, StockAllocation.packs, Product.service_area)
        .join(StockAllocation, StockAllocation.item_id == OrderItem.id)
        .join(Product, Product.id == StockAllocation.product_id)
        .where(OrderItem.order_id.in_(requested))).all()
    capacity = dict.fromkeys(requested, 0)
    service_areas = {key: set() for key in requested}
    for order_id, packs, area in allocation_rows:
        capacity[order_id] += packs
        service_areas[order_id].add(area.strip().casefold())

    area = data.area.casefold()
    for order in orders:
        if (order.status not in {"accepted", "partially_fulfilled"} or order.delivery_stage != "not_dispatched"
                or order.expected_delivery != data.delivery_date or not capacity[order.id]):
            raise HTTPException(409, "Orders must be allocated, awaiting dispatch, and scheduled for the plan date")
        if awaiting_payment(session, order):
            raise HTTPException(409, f"ORD-{order.id:05d} is awaiting payment before dispatch.")
        retailer = session.get(Business, order.retailer_id)
        if retailer.entrance_lat is None or retailer.entrance_lng is None:
            raise HTTPException(409, "The retailer must confirm the shop entrance before dispatch.")
        requested[order.id].latitude = retailer.entrance_lat
        requested[order.id].longitude = retailer.entrance_lng
        retailer_area = retailer.area
        order_areas = {retailer_area.strip().casefold()} if retailer_area else service_areas[order.id]
        if order_areas != {area}:
            raise HTTPException(422, "Every order must belong to the plan delivery area")
    if sum(capacity.values()) > data.capacity_packs:
        raise HTTPException(422, "Orders exceed vehicle capacity")

    driver = reserve(session, supplier.id, data.driver_id, data.delivery_date, data.capacity_packs)
    plan = DeliveryPlan(supplier_id=supplier.id, driver_reference=driver.name, **data.model_dump(exclude={"stops"}))
    plan.stops = [DeliveryStop(**stop.model_dump(), packs=capacity[stop.order_id]) for stop in data.stops]
    optimize(plan)
    session.add(plan)
    return publish(session, plan, driver)


@router.post("/{plan_id}/optimize", response_model=PlanResult)
def optimize_plan(plan_id: PathID, session: Database, supplier: Supplier):
    plan = owned_plan(session, supplier, plan_id, lock=True)
    optimize(plan)
    session.commit()
    return describe(session, plan)


@router.put("/{plan_id}/sequence", response_model=PlanResult)
def set_sequence(plan_id: PathID, data: SequenceInput, session: Database, supplier: Supplier):
    plan = owned_plan(session, supplier, plan_id, lock=True)
    positions = {key: position for position, key in enumerate(data.order_ids, 1)}
    if len(data.order_ids) != len(plan.stops) or positions.keys() != {stop.order_id for stop in plan.stops}:
        raise HTTPException(422, "Include every planned order exactly once")
    plan.routing_method = "manual"
    for stop in plan.stops:
        stop.sequence = positions[stop.order_id]
        if stop.sequence == 1:
            plan.start_lat, plan.start_lng = stop.latitude, stop.longitude
    session.commit()
    return describe(session, plan)


@router.put("/{plan_id}/driver", response_model=PlanResult)
def assign_driver(plan_id: PathID, data: DriverInput, session: Database, supplier: Supplier):
    plan = owned_plan(session, supplier, plan_id, lock=True)
    from app.models.ledger import Inspection
    if session.scalar(select(Inspection.order_id).join(DeliveryStop, Inspection.stop_id == DeliveryStop.id)
                      .where(DeliveryStop.plan_id == plan.id).limit(1)):
        raise HTTPException(409, "Driver assignment is locked for inspection.")
    if plan.completed_driver_id or session.scalar(select(Order.id).join(DeliveryStop, DeliveryStop.order_id == Order.id)
            .where(DeliveryStop.plan_id == plan.id, Order.delivery_stage == "delivered_in_inspection")):
        raise HTTPException(409, "Cannot reassign after a delivery has been recorded.")
    plan.driver_position = None
    if plan.driver_id == data.driver_id:
        raise HTTPException(409, "Choose a different driver.")
    driver = reserve(session, supplier.id, data.driver_id, plan.delivery_date,
                     sum(stop.packs for stop in plan.stops), plan.id)
    plan.driver_id = driver.id
    plan.capacity_packs = driver.capacity
    plan.driver_reference = driver.name
    return publish(session, plan, driver)

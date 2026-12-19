import secrets
from datetime import datetime, timedelta, timezone
from argon2.exceptions import VerificationError, InvalidHashError
from typing import Annotated

from pydantic import BaseModel, Field
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Response
from fastapi.security import HTTPAuthorizationCredentials
import jwt
from sqlalchemy import select

from app.core.auth import (
    TOKEN_ISSUER,
    Database,
    Retailer,
    Supplier,
    bearer,
    token_secret, password_hasher, dummy_hash,
    unauthorized,
)
from app.core.environment import registration_mode
from app.models.core import Business, Order, OrderItem, StockAllocation
from app.models.delivery import DeliveryProof
from app.models.routing import DeliveryPlan, DeliveryStop, FleetDriver
from app.services.fleet import today
from app.services.receipt_state import receipt_state
from app.services.verification import normalise_phone, hash_secret_code
from app.services.catalogue import PathID
from app.services.fulfilment import record_delivery_stage
from app.services.orders import owned_order
from app.views.delivery import (
    DeliveryProgress,
    DeliveryView,
    DriverAllocatedLine,
    DriverAssignmentView,
    DriverLogin,
    DriverStopDetail,
    ProofInput,
    ProofView,
)

router = APIRouter(tags=["Delivery tracking and proof"])
Credentials = Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)]
DRIVER_ACCESS_HOURS = 24


def driver_accounts():
    return select(FleetDriver).join(Business, Business.id == FleetDriver.supplier_id).where(
        Business.registration_mode == registration_mode(), Business.verified.is_(True),
        Business.role == "supplier", Business.suspended.is_(False), FleetDriver.suspended.is_(False), FleetDriver.status == "approved",
        FleetDriver.expires >= today(), FleetDriver.password_hash.is_not(None),
        FleetDriver.is_sample.is_(False) if registration_mode() != "demo" else True)


@router.post("/driver/login")
def driver_login(data: DriverLogin, session: Database, response: Response):
    from app.services.activity import audit
    phone = normalise_phone(data.phone)
    driver = session.scalar(driver_accounts().where(FleetDriver.phone == phone).with_for_update(of=FleetDriver))
    now = datetime.now(timezone.utc)
    if driver and driver.locked_until and driver.locked_until > now:
        raise unauthorized()
    try:
        password_hasher.verify(driver.password_hash if driver else dummy_hash, data.password)
    except (VerificationError, InvalidHashError):
        if driver:
            audit(session, ("anonymous","Unauthenticated"), "Login failed", f"FleetDriver {driver.id}", {})
            driver.attempts += 1
            if driver.attempts >= 5:
                driver.locked_until = now + timedelta(minutes=15)
                driver.attempts = 0
            session.commit()
        raise unauthorized() from None
    if not driver:
        raise unauthorized()
    driver.attempts = 0
    driver.locked_until = None
    audit(session, (f"driver:{driver.id}",driver.name), "Signed in", f"FleetDriver {driver.id}", {})
    expires = now + timedelta(hours=DRIVER_ACCESS_HOURS)
    token = jwt.encode({"sub":str(driver.id), "role":"driver", "aud":"driver-account", "version":driver.session_version,
                        "iat":now, "exp":expires, "iss":TOKEN_ISSUER},
                       token_secret(), algorithm="HS256")
    session.commit()
    response.headers["Cache-Control"] = "no-store"
    return {"access_token":token, "token_type":"bearer", "expires_at":expires, "name":driver.name}


def current_driver(session, credentials):
    if not credentials:
        raise unauthorized()
    try:
        claims = jwt.decode(credentials.credentials, token_secret(), algorithms=["HS256"],
                            audience="driver-account", issuer=TOKEN_ISSUER,
                            options={"require":["exp", "iat", "sub", "role"]})
        if claims["role"] != "driver":
            raise unauthorized()
        driver = session.scalar(driver_accounts().where(FleetDriver.id == int(claims["sub"])))
    except (jwt.InvalidTokenError, ValueError, TypeError):
        raise unauthorized() from None
    if not driver or claims.get("version", 0) != driver.session_version:
        raise unauthorized()
    session.info["audit_actor"] = (f"driver:{driver.id}", driver.name)
    return driver


def assignments(driver):
    return select(DeliveryPlan).where(DeliveryPlan.supplier_id == driver.supplier_id,
        (DeliveryPlan.driver_id == driver.id) | (DeliveryPlan.completed_driver_id == driver.id))


@router.get("/driver/routes")
def routes(session: Database, credentials: Credentials, response: Response):
    driver = current_driver(session, credentials)
    from sqlalchemy.orm import selectinload
    rows = session.scalars(assignments(driver).options(selectinload(DeliveryPlan.stops))
                           .order_by(DeliveryPlan.delivery_date.desc(), DeliveryPlan.id.desc())).all()
    ids = [stop.order_id for plan in rows for stop in plan.stops]
    delivered = set(session.scalars(select(Order.id).where(
        Order.id.in_(ids), Order.delivery_stage == "delivered_in_inspection"
    ))) if ids else set()
    response.headers["Cache-Control"] = "no-store"
    from app.controllers.demo_payments import summary
    cash = {}
    for o in session.scalars(select(Order).where(Order.id.in_(ids),
            Order.payment_method.in_(["cod","advance_cod"]),Order.delivery_stage.in_(["arrived","delivered_in_inspection"]))):
        if o.cash.get("settled"):
            continue
        pending = not o.cash.get("review") and "driver" not in o.cash
        amount = summary(session,o)["cash_due"] if pending else o.cash.get("driver")
        if pending and not amount:
            continue
        label = ("Cash discrepancy" if o.cash.get("review") else
                 "Record cash collection" if pending else
                 "Awaiting supplier handover" if o.cash.get("matched") else "Waiting for retailer confirmation")
        cash[o.id] = dict(order=o.id, label=label, needs_driver=pending, amount=amount)
    return [dict(cash=[cash[s.order_id] for s in p.stops if s.order_id in cash],
                 id=p.id, date=p.delivery_date, area=p.area, unread=p.seen_at is None,
                 assigned_at=p.assigned_at, count=len(p.stops),
                 completed=sum(stop.order_id in delivered for stop in p.stops)) for p in rows]


@router.post("/driver/routes/{plan_id}/seen")
def seen(plan_id: PathID, session: Database, credentials: Credentials):
    driver = current_driver(session, credentials)
    plan = session.scalar(assignments(driver).filter_by(id=plan_id).with_for_update())
    if not plan:
        raise HTTPException(404, "Route not found.")
    plan.seen_at = datetime.now(timezone.utc)
    session.commit()
    return {"seen": True}


@router.get("/driver/routes/{plan_id}", response_model=DriverAssignmentView)
def assigned_deliveries(session: Database, credentials: Credentials, plan_id: PathID):
    driver = current_driver(session, credentials)
    plan = session.scalar(assignments(driver).filter_by(id=plan_id))
    if not plan:
        raise HTTPException(404, "Route not found.")
    stops_sorted = sorted(plan.stops, key=lambda s: s.sequence)
    stop_details: list[DriverStopDetail] = []
    for stop in stops_sorted:
        order = session.get(Order, stop.order_id)
        retailer = session.get(Business, order.retailer_id) if order else None
        proof = session.get(DeliveryProof, stop.order_id)
        cash_to_collect = None
        if order and order.payment_method in ("cod", "advance_cod") and "driver" not in (order.cash or {}):
            from app.controllers.demo_payments import summary
            due = summary(session, order)["cash_due"]
            if due is not None:
                cash_to_collect = str(due)
        alloc_rows = session.execute(
            select(StockAllocation, OrderItem)
            .join(OrderItem, StockAllocation.item_id == OrderItem.id)
            .where(OrderItem.order_id == stop.order_id)
            .order_by(OrderItem.id, StockAllocation.id)
        ).all()
        allocated_items = []
        for alloc, item in alloc_rows:
            product_name = item.product_name
            pack_label = item.pack_label
            if item.replacement and item.replacement.status == "approved" and alloc.product_id == item.replacement.product_id:
                product_name = item.replacement.product_name
                pack_label = item.replacement.pack_label
            allocated_items.append(
                DriverAllocatedLine(
                    line_id=item.id,
                    product_id=alloc.product_id,
                    product_name=product_name,
                    pack_label=pack_label,
                    allocated_units=alloc.packs * (alloc.units_per_pack or 0),
                )
            )
        stop_details.append(
            DriverStopDetail(
                order_id=stop.order_id,
                sequence=stop.sequence,
                priority=stop.priority,
                packs=stop.packs,
                latitude=stop.latitude,
                longitude=stop.longitude,
                retailer_name=retailer.name if retailer else f"Retailer #{order.retailer_id if order else ''}",
                retailer_address=retailer.address if retailer else None,
                retailer_phone=retailer.phone if retailer else None,
                cash_to_collect=cash_to_collect,
                order_status=order.status if order else "unknown",
                delivery_stage=order.delivery_stage if order else "not_dispatched",
                receipt_state=receipt_state(session, order) if order else "in_transit",
                allocated_items=allocated_items,
                proof=ProofView.model_validate(proof) if proof else None,
            )
        )
    return DriverAssignmentView(
        plan_id=plan.id,
        driver_reference=plan.driver_reference,
        delivery_date=plan.delivery_date,
        area=plan.area,
        capacity_packs=plan.capacity_packs,
        routing_method=plan.routing_method,
        stops=stop_details,
    )


def driver_order(session, credentials, order_id):
    driver = current_driver(session, credentials)
    plan = session.scalar(assignments(driver).join(DeliveryStop).where(
        DeliveryStop.order_id == order_id).with_for_update(of=DeliveryPlan))
    if not plan:
        raise HTTPException(404, "Order not assigned to this driver.")
    supplier = session.get(Business, driver.supplier_id)
    order = session.scalar(
        select(Order)
        .join(DeliveryStop, DeliveryStop.order_id == Order.id)
        .where(
            Order.id == order_id,
            Order.supplier_id == supplier.id,
            DeliveryStop.plan_id == plan.id,
        )
        .with_for_update(of=Order)
    )
    if order is None:
        raise HTTPException(404, "Order not found on this delivery plan")
    session.info["actor_id"] = supplier.id
    session.info["actor_name"] = f"Driver: {plan.driver_reference}"
    return plan, supplier, order


def delivery_view(session, order, proof=None):
    if proof is None:
        proof = session.get(DeliveryProof, order.id)
    from app.models.complaints import Complaint
    return DeliveryView(
        issue_id=session.scalar(select(Complaint.complaint_id).where(
            Complaint.order_id == str(order.id), Complaint.status.in_(["open","escalated"]))),
        receipt_state=receipt_state(session, order),
        order_id=order.id,
        stage=order.delivery_stage,
        proof=ProofView.model_validate(proof) if proof else None,
    )


@router.get("/retailer/orders/{order_id}/delivery", response_model=DeliveryView)
def retailer_delivery(order_id: PathID, session: Database, retailer: Retailer):
    return delivery_view(session, owned_order(session, retailer, order_id))


@router.get("/supplier/orders/{order_id}/delivery", response_model=DeliveryView)
def supplier_delivery(order_id: PathID, session: Database, supplier: Supplier):
    return delivery_view(session, owned_order(session, supplier, order_id))


@router.put("/driver/orders/{order_id}/delivery/status", response_model=DeliveryView)
def update_progress(order_id: PathID, data: DeliveryProgress, session: Database, credentials: Credentials, tasks: BackgroundTasks):
    from sqlalchemy import text
    from app.controllers.chat import signal
    plan, supplier, order = driver_order(session, credentials, order_id)
    changed = order.delivery_stage != data.stage
    record_delivery_stage(session, supplier, order, data.stage)
    if changed and data.stage in ("on_route", "arrived"):
        session.execute(text("""INSERT INTO delivery_messages(order_id,sender,body,event)
            VALUES(:oid,:sender,:body,:stage) ON CONFLICT DO NOTHING"""),
            dict(oid=order.id,sender=f"driver:{plan.driver_id}",stage=data.stage,
                 body="Driver is on the way" if data.stage=="on_route" else "Driver has arrived"))
        targets = [f"retailer:{order.retailer_id}", f"supplier:{order.supplier_id}",f"driver:{plan.driver_id}"]
    else:
        targets = []
    session.commit()
    if targets:
        tasks.add_task(signal, targets)
    return delivery_view(session, order)


@router.post("/retailer/orders/{order_id}/delivery/otp")
def delivery_code(order_id: PathID, session: Database, retailer: Retailer, response: Response):
    order = owned_order(session, retailer, order_id, lock=True)
    if order.delivery_stage != "arrived":
        raise HTTPException(409, "Wait for the driver to arrive.")
    driver = session.scalar(select(DeliveryPlan.driver_id).join(DeliveryStop).where(DeliveryStop.order_id == order.id))
    if not driver:
        raise HTTPException(409, "No driver assigned.")
    now = datetime.now(timezone.utc).timestamp()
    previous = order.delivery_challenge or {}
    if now < previous.get("retry", 0):
        raise HTTPException(429, "Wait before requesting another delivery code.")
    code = f"{secrets.randbelow(1000000):06d}"
    order.delivery_challenge = dict(digest=hash_secret_code(f"delivery:{order.id}:{driver}", code),
                                    expires=now+300, retry=now+30, attempts=0)
    session.commit()
    response.headers["Cache-Control"] = "no-store"
    return {"code": code}


def verify_delivery_code(session, order, driver, code):
    challenge = order.delivery_challenge or {}
    if challenge.get("expires", 0) <= datetime.now(timezone.utc).timestamp() or challenge["attempts"] >= 5:
        raise HTTPException(409, "Ask the shop for a new delivery code.")
    digest = hash_secret_code(f"delivery:{order.id}:{driver}", code)
    if not secrets.compare_digest(digest, challenge["digest"]):
        challenge = dict(challenge, attempts=challenge["attempts"] + 1)
        if challenge["attempts"] >= 5:
            challenge["retry"] = challenge["expires"]
        order.delivery_challenge = challenge
        session.commit()
        raise HTTPException(422, "Incorrect delivery code.")
    order.delivery_challenge = {"verified":True}


@router.put("/driver/orders/{order_id}/delivery/proof", response_model=DeliveryView)
def record_proof(order_id: PathID, data: ProofInput, session: Database, credentials: Credentials, tasks: BackgroundTasks):
    plan, supplier, order = driver_order(session, credentials, order_id)
    quantities = sorted(
        (line.model_dump() for line in data.quantities),
        key=lambda line: (line["line_id"], line["product_id"]),
    )
    proof = session.get(DeliveryProof, order.id)
    if proof:
        if (proof.recipient, proof.quantities) != (data.recipient, quantities):
            raise HTTPException(409, "Delivery proof already recorded")
        return delivery_view(session, order, proof)
    if order.delivery_stage != "arrived":
        raise HTTPException(409, "Delivery must reach arrived status before proof can be recorded")
    allocations = session.scalars(select(StockAllocation).join(OrderItem).where(OrderItem.order_id == order.id)).all()
    if any(not allocation.units_per_pack for allocation in allocations):
        raise HTTPException(409, "Confirm the pack size of legacy allocations before recording proof")
    limits = {
        (allocation.item_id, allocation.product_id): allocation.packs * allocation.units_per_pack
        for allocation in allocations
    }
    counts = {(line.line_id, line.product_id): line.units for line in data.quantities}
    if len(counts) != len(quantities) or counts.keys() != limits.keys():
        raise HTTPException(422, "Provide one count for each allocated line and product")
    if any(count > limits[key] for key, count in counts.items()):
        raise HTTPException(422, "Delivered units exceed allocated units")
    verify_delivery_code(session, order, plan.driver_id, data.otp)
    proof = DeliveryProof(
        order_id=order.id,
        recipient=data.recipient,
        driver_reference=plan.driver_reference,
        delivered_at=datetime.now(timezone.utc),
        quantities=quantities,
    )
    session.add(proof)
    record_delivery_stage(session, supplier, order, "delivered_in_inspection")
    plan.driver_position = None
    session.flush()
    if not session.scalar(select(Order.id).join(DeliveryStop, DeliveryStop.order_id == Order.id)
            .where(DeliveryStop.plan_id == plan.id, Order.delivery_stage != "delivered_in_inspection")):
        plan.completed_driver_id, plan.driver_id = plan.driver_id, None
    from app.controllers.chat import signal
    tasks.add_task(signal, [f"retailer:{order.retailer_id}", f"supplier:{order.supplier_id}"])
    session.commit()
    return delivery_view(session, order, proof)


class DriverPosition(BaseModel):
    accuracy: float | None = Field(default=None,ge=0,allow_inf_nan=False)
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)


@router.put("/driver/orders/{order_id}/delivery/location")
def share_position(order_id: PathID, session: Database, credentials: Credentials, tasks: BackgroundTasks, data: DriverPosition | None = None):
    plan, _, order = driver_order(session, credentials, order_id)
    if order.delivery_stage not in ("on_route", "arrived"):
        raise HTTPException(409, "Location sharing requires an active delivery.")
    if not data and (plan.driver_position or {}).get("order") != order.id:
        return {"shared":False}
    plan.driver_position = dict(order=order.id, accuracy=data.accuracy, lat=round(data.lat, 5), lng=round(data.lng, 5),
                                at=datetime.now(timezone.utc).timestamp()) if data else None
    targets = [f"retailer:{order.retailer_id}", f"supplier:{order.supplier_id}"]
    session.commit()
    from app.controllers.chat import signal
    tasks.add_task(signal, targets)
    return {"shared": bool(data)}

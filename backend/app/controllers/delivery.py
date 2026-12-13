from datetime import datetime, timedelta, timezone
from hashlib import sha256
import secrets
from secrets import token_urlsafe
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Response
from fastapi.security import HTTPAuthorizationCredentials
import jwt
from sqlalchemy import select

from app.core.auth import (
    TOKEN_ISSUER,
    Database,
    Retailer,
    Supplier,
    bearer,
    token_secret,
    unauthorized,
)
from app.core.environment import registration_mode
from app.models.core import Business, Order, OrderItem, StockAllocation
from app.models.delivery import DeliveryProof
from app.models.routing import DeliveryPlan, DeliveryStop
from app.services.catalogue import PathID
from app.services.fulfilment import record_delivery_stage
from app.services.orders import owned_order
from app.services.routing import result
from app.views.delivery import (
    DeliveryProgress,
    DeliveryView,
    DriverAllocatedLine,
    DriverAssignmentView,
    DriverOtpIssued,
    DriverOtpLogin,
    DriverStopDetail,
    ProofInput,
    ProofView,
)
from app.views.routing import PlanResult

router = APIRouter(tags=["Delivery tracking and proof"])
Credentials = Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)]
DRIVER_ACCESS_HOURS = 24


def _otp_digest(plan_id: int, otp: str) -> str:
    return sha256(f"otp:{plan_id}:{otp}".encode()).hexdigest()


@router.post("/supplier/delivery-plans/{plan_id}/driver-access")
def issue_driver_access(plan_id: PathID, response: Response, session: Database, supplier: Supplier):
    plan = session.scalar(select(DeliveryPlan).filter_by(id=plan_id, supplier_id=supplier.id).with_for_update())
    if plan is None:
        raise HTTPException(404, "Delivery plan not found")
    token = token_urlsafe(32)
    plan.driver_token_hash = sha256(token.encode()).hexdigest()
    plan.driver_token_expiry = datetime.now(timezone.utc) + timedelta(hours=DRIVER_ACCESS_HOURS)
    session.commit()
    response.headers["Cache-Control"] = "no-store"
    return {"access_token": token, "token_type": "bearer", "expires_at": plan.driver_token_expiry}


@router.post("/supplier/delivery-plans/{plan_id}/driver-otp", response_model=DriverOtpIssued)
def issue_driver_otp(plan_id: PathID, response: Response, session: Database, supplier: Supplier):
    plan = session.scalar(select(DeliveryPlan).filter_by(id=plan_id, supplier_id=supplier.id).with_for_update())
    if plan is None:
        raise HTTPException(404, "Delivery plan not found")
    otp = f"{secrets.randbelow(10**6):06d}"
    plan.driver_token_hash = _otp_digest(plan.id, otp)
    plan.driver_token_expiry = datetime.now(timezone.utc) + timedelta(hours=DRIVER_ACCESS_HOURS)
    session.commit()
    response.headers["Cache-Control"] = "no-store"
    return DriverOtpIssued(
        plan_id=plan.id,
        driver_reference=plan.driver_reference,
        otp=otp,
        expires_at=plan.driver_token_expiry,
    )


@router.post("/driver/login")
def driver_login(data: DriverOtpLogin, session: Database):
    now = datetime.now(timezone.utc)
    digest = _otp_digest(data.plan_id, data.otp)
    plan = session.scalar(
        select(DeliveryPlan).where(
            DeliveryPlan.id == data.plan_id,
            DeliveryPlan.driver_token_hash == digest,
            DeliveryPlan.driver_token_expiry > now,
        ).with_for_update()
    )
    if plan is None:
        raise HTTPException(401, "Invalid delivery plan ID or expired OTP.")
    supplier = session.get(Business, plan.supplier_id)
    if supplier is None or supplier.role != "supplier" or not supplier.verified or supplier.registration_mode != registration_mode():
        raise unauthorized()
    session_key = secrets.token_hex(32)
    plan.driver_token_hash = session_key
    token = jwt.encode(
        {
            "sub": str(plan.id),
            "role": "driver",
            "plan_id": plan.id,
            "driver_reference": plan.driver_reference,
            "token_hash": session_key,
            "iat": now,
            "exp": plan.driver_token_expiry,
            "iss": TOKEN_ISSUER,
        },
        token_secret(),
        algorithm="HS256",
    )
    session.commit()
    return {
        "access_token": token,
        "token_type": "bearer",
        "expires_at": plan.driver_token_expiry,
        "plan_id": plan.id,
        "driver_reference": plan.driver_reference,
    }


def driver_plan(session, credentials, *, lock=False):
    if credentials is None or len(credentials.credentials) > 1024:
        raise unauthorized()
    now = datetime.now(timezone.utc)
    raw = credentials.credentials
    plan = None

    # Accept either a JWT issued by /driver/login or the raw bearer token from /driver-access.
    if raw.count(".") == 2:
        try:
            claims = jwt.decode(
                raw,
                token_secret(),
                algorithms=["HS256"],
                issuer=TOKEN_ISSUER,
                options={"require": ["sub", "role", "plan_id", "token_hash", "iat", "exp", "iss"]},
            )
            if claims.get("role") != "driver":
                raise unauthorized()
            query = select(DeliveryPlan).where(
                DeliveryPlan.id == int(claims["plan_id"]),
                DeliveryPlan.driver_token_hash == claims["token_hash"],
                DeliveryPlan.driver_token_expiry > now,
            )
            plan = session.scalar(query.with_for_update() if lock else query)
        except (jwt.InvalidTokenError, ValueError, TypeError):
            plan = None

    if plan is None:
        digest = sha256(raw.encode()).hexdigest()
        query = select(DeliveryPlan).where(
            DeliveryPlan.driver_token_hash == digest,
            DeliveryPlan.driver_token_expiry > now,
        )
        plan = session.scalar(query.with_for_update() if lock else query)

    if plan is None:
        raise unauthorized()
    supplier = session.get(Business, plan.supplier_id)
    if supplier.role != "supplier" or not supplier.verified or supplier.registration_mode != registration_mode():
        raise unauthorized()
    return plan, supplier


@router.get("/driver/delivery-plan", response_model=PlanResult)
def assigned_plan(session: Database, credentials: Credentials):
    plan, _ = driver_plan(session, credentials)
    return result(plan)


@router.get("/driver/deliveries", response_model=DriverAssignmentView)
def assigned_deliveries(session: Database, credentials: Credentials):
    plan, _ = driver_plan(session, credentials)
    stops_sorted = sorted(plan.stops, key=lambda s: s.sequence)
    stop_details: list[DriverStopDetail] = []
    for stop in stops_sorted:
        order = session.get(Order, stop.order_id)
        retailer = session.get(Business, order.retailer_id) if order else None
        proof = session.get(DeliveryProof, stop.order_id)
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
                order_status=order.status if order else "unknown",
                delivery_stage=order.delivery_stage if order else "not_dispatched",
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
        start_lat=plan.start_lat,
        start_lng=plan.start_lng,
        routing_method=plan.routing_method,
        stops=stop_details,
    )


def driver_order(session, credentials, order_id):
    plan, supplier = driver_plan(session, credentials, lock=True)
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
    return DeliveryView(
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
def update_progress(order_id: PathID, data: DeliveryProgress, session: Database, credentials: Credentials):
    _, supplier, order = driver_order(session, credentials, order_id)
    record_delivery_stage(session, supplier, order, data.stage)
    session.commit()
    return delivery_view(session, order)


@router.put("/driver/orders/{order_id}/delivery/proof", response_model=DeliveryView)
def record_proof(order_id: PathID, data: ProofInput, session: Database, credentials: Credentials):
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
    proof = DeliveryProof(
        order_id=order.id,
        recipient=data.recipient,
        driver_reference=plan.driver_reference,
        delivered_at=datetime.now(timezone.utc),
        quantities=quantities,
    )
    session.add(proof)
    record_delivery_stage(session, supplier, order, "delivered_in_inspection")
    session.commit()
    return delivery_view(session, order, proof)

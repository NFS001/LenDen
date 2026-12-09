from datetime import datetime, timedelta, timezone
from hashlib import sha256
from secrets import token_urlsafe
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Response
from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy import select

from app.auth import Database, Retailer, Supplier, bearer, unauthorized
from app.catalogue import PathID
from app.delivery_models import DeliveryProof
from app.delivery_views import DeliveryProgress, DeliveryView, ProofInput, ProofView
from app.fulfilment import record_delivery_stage
from app.models import Business, Order, OrderItem, StockAllocation
from app.orders import owned_order
from app.routing import result
from app.routing_models import DeliveryPlan, DeliveryStop
from app.routing_views import PlanResult

router = APIRouter(tags=["Delivery tracking and proof"])
Credentials = Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)]
DRIVER_ACCESS_HOURS = 24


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


def driver_plan(session, credentials, *, lock=False):
    if credentials is None or len(credentials.credentials) > 256:
        raise unauthorized()
    digest = sha256(credentials.credentials.encode()).hexdigest()
    query = select(DeliveryPlan).where(
        DeliveryPlan.driver_token_hash == digest,
        DeliveryPlan.driver_token_expiry > datetime.now(timezone.utc),
    )
    plan = session.scalar(query.with_for_update() if lock else query)
    if plan is None:
        raise unauthorized()
    supplier = session.get(Business, plan.supplier_id)
    if supplier.role != "supplier" or not supplier.verified:
        raise unauthorized()
    return plan, supplier


@router.get("/driver/delivery-plan", response_model=PlanResult)
def assigned_plan(session: Database, credentials: Credentials):
    plan, _ = driver_plan(session, credentials)
    return result(plan)


def driver_order(session, credentials, order_id):
    plan, supplier = driver_plan(session, credentials, lock=True)
    order = session.scalar(select(Order).join(DeliveryStop, DeliveryStop.order_id == Order.id).where(
        Order.id == order_id, Order.supplier_id == supplier.id, DeliveryStop.plan_id == plan.id,
    ).with_for_update(of=Order))
    if order is None:
        raise HTTPException(404, "Order not found on this delivery plan")
    return plan, supplier, order


def delivery_view(session, order, proof=None):
    if proof is None:
        proof = session.get(DeliveryProof, order.id)
    return DeliveryView(order_id=order.id, stage=order.delivery_stage,
                        proof=ProofView.model_validate(proof) if proof else None)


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
    quantities = sorted((line.model_dump() for line in data.quantities),
                        key=lambda line: (line["line_id"], line["product_id"]))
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
    limits = {(allocation.item_id, allocation.product_id): allocation.packs * allocation.units_per_pack
              for allocation in allocations}
    counts = {(line.line_id, line.product_id): line.units for line in data.quantities}
    if len(counts) != len(quantities) or counts.keys() != limits.keys():
        raise HTTPException(422, "Provide one count for each allocated line and product")
    if any(count > limits[key] for key, count in counts.items()):
        raise HTTPException(422, "Delivered units exceed allocated units")
    proof = DeliveryProof(order_id=order.id, recipient=data.recipient, driver_reference=plan.driver_reference,
                          delivered_at=datetime.now(timezone.utc), quantities=quantities)
    session.add(proof)
    record_delivery_stage(session, supplier, order, "delivered_in_inspection")
    session.commit()
    return delivery_view(session, order, proof)

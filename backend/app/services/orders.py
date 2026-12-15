from datetime import datetime, timezone
from decimal import Decimal
from hashlib import sha256
import json

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import object_session, selectinload

from app.services.catalogue import PRODUCT_DETAILS, price_snapshot
from app.models.core import Business, Order, OrderHistory, OrderItem, Product, ReorderRecommendation
from app.views.common import MAX_PACKS, OrderItemView, OrderPage, OrderView

GROUPS = {
    "pending": ("pending",),
    "processing": ("accepted", "partially_fulfilled", "replacement_pending"),
    "delivered": ("delivered",),
    "closed": ("cancelled", "rejected"),
}
ORDER_DETAILS = (
    selectinload(Order.items).selectinload(OrderItem.replacement),
    selectinload(Order.history),
)


def order_view(order, session=None, summaries=None):
    from app.services.ledger import reputation
    summary = {}
    if session is not None:
        if summaries is None:
            summaries = {}
        for role, business_id in (("retailer", order.retailer_id), ("supplier", order.supplier_id)):
            if business_id not in summaries:
                summaries[business_id] = reputation(session, session.get(Business, business_id))
            summary[f"{role}_reputation"] = summaries[business_id]
            if role=="retailer":
                from app.services.standing import standing
                if ("credit",business_id) not in summaries:
                    facts=standing(session, session.get(Business,business_id))
                    summaries[("credit",business_id)]={k:facts[k] for k in ("rating","flag","warning","restricted")}
                summary["retailer_credit"]=summaries[("credit",business_id)]
    group = next(group for group, statuses in GROUPS.items() if order.status in statuses)
    requested = sum((item.unit_price * item.quantity for item in order.items), Decimal("0.00"))
    confirmed = sum((item.unit_price * item.confirmed_packs for item in order.items), Decimal("0.00"))
    for item in order.items:
        if item.replacement and item.replacement.status == "approved":
            confirmed += item.replacement.unit_price * item.replacement.quantity
    session = object_session(order)
    supplier = session.get(Business, order.supplier_id) if session else None
    can_change_pending = order.status == "pending" and supplier is not None and supplier.verified
    retailer = session.get(Business, order.retailer_id) if session else None
    return OrderView(
        supplier_name=supplier.name if supplier else None,
        payment_method=order.payment_method, credit_days=order.credit_days, advance_percent=order.advance_percent,
        retailer_name=retailer.name if retailer else None,
        retailer_area=retailer.area if retailer else None,
        **summary, id=order.id, retailer_id=order.retailer_id, supplier_id=order.supplier_id,
        status=order.status, group=group, delivery_stage=order.delivery_stage,
        expected_delivery=order.expected_delivery, created_at=order.created_at,
        allows_pending_edits=bool(can_change_pending and supplier.allows_pending_edits),
        allows_pending_cancellations=bool(can_change_pending and supplier.allows_pending_cancellations),
        requested_total=requested, confirmed_total=confirmed,
        items=[OrderItemView.model_validate(item) for item in order.items],
        history=order.history,
    )


def owned_order(session, business, order_id, *, lock=False):
    owner = Order.retailer_id if business.role == "retailer" else Order.supplier_id
    query = select(Order).where(Order.id == order_id, owner == business.id).options(*ORDER_DETAILS)
    if lock:
        query = query.with_for_update(of=Order).execution_options(populate_existing=True)
    order = session.scalar(query)
    if order is None:
        raise HTTPException(404, "Order not found.")
    return order


def list_orders(session, business, group, page, page_size):
    owner = Order.retailer_id if business.role == "retailer" else Order.supplier_id
    query = select(Order).where(owner == business.id)
    if group:
        query = query.where(Order.status.in_(GROUPS[group]))
    total = session.scalar(select(func.count()).select_from(query.subquery()))
    orders = session.scalars(query.options(*ORDER_DETAILS).order_by(Order.id.desc())
                             .offset((page - 1) * page_size).limit(page_size))
    summaries = {}
    return OrderPage(items=[order_view(order, session, summaries) for order in orders], page=page,
                     page_size=page_size, total=total)


def add_history(order, actor, event, detail=None):
    session = object_session(actor)
    actor_id = session.info.get("actor_id", actor.id) if session else actor.id
    actor_name = session.info.get("actor_name", actor.name) if session else actor.name
    order.history.append(OrderHistory(actor_id=actor_id, actor_name=actor_name, event=event, status=order.status, detail=detail))


def locked_products(session, product_ids):
    # Order mutations lock the order first, then product rows in ID order.
    # Refresh loaded rows after waiting so we always see the latest stock.
    products = session.scalars(
        select(Product).where(Product.id.in_(set(product_ids))).options(*PRODUCT_DETAILS)
        .order_by(Product.id).with_for_update(of=Product).execution_options(populate_existing=True)
    )
    return {product.id: product for product in products}


def is_available_product(product):
    return (product is not None and product.active and product.brand.verified
            and not product.supplier.suspended and product.supplier.verified and product.supplier.role == "supplier")


def validate_purchase(product, quantity):
    # Recommendation defaults enter here without a quantity in the request body.
    if not 1 <= quantity <= MAX_PACKS:
        raise HTTPException(422, f"Quantity must be between 1 and {MAX_PACKS} packs.")
    if not is_available_product(product):
        raise HTTPException(404, "Product not available in the catalogue.")
    if quantity < product.minimum_packs:
        raise HTTPException(422, f"Product {product.id} requires at least {product.minimum_packs} packs.")
    if quantity > product.available_packs:
        raise HTTPException(409, f"Product {product.id} has insufficient stock.")


def request_fingerprint(payload, sort_by):
    body = payload.model_dump(mode="json")
    if body.get("payment_method") is None:
        body.pop("payment_method", None)
    for line in body["items"]:
        if line.get("expected_unit_price") is None:
            line.pop("expected_unit_price", None)
    body["items"].sort(key=sort_by)
    return sha256(json.dumps(body, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def create_orders(session, retailer, data):
    request_hash = request_fingerprint(
        data, lambda item: (item["product_id"] or 0, item["recommendation_id"] or 0,
                            item["quantity"] or 0),
    )
    # Serialise submissions by this retailer so retries cannot create a second batch.
    session.scalar(select(Business.id).where(Business.id == retailer.id)
                   .with_for_update(key_share=True))
    existing = list(session.scalars(select(Order).where(
        Order.retailer_id == retailer.id, Order.request_id == data.request_id,
    ).options(*ORDER_DETAILS).order_by(Order.id)))
    if existing:
        if existing[0].request_hash != request_hash:
            raise HTTPException(409, "This request_id already belongs to a different submission.")
        return existing

    from app.services.standing import standing
    if data.payment_method in ("online","advance_cod","advance_credit"):
        from app.core.environment import registration_mode
        if registration_mode() != "demo":
            raise HTTPException(409,"Online payments are unavailable.")
    if data.payment_method in (None, "credit", "advance_credit") and standing(session, retailer)["restricted"]:
        raise HTTPException(409, "Credit paused. Choose prepaid or cash on delivery.")
    selections = {}
    for item in data.items:
        product_id, quantity = item.product_id, item.quantity
        if item.recommendation_id is not None:
            recommendation = session.scalar(select(ReorderRecommendation).where(
                ReorderRecommendation.id == item.recommendation_id,
                ReorderRecommendation.retailer_id == retailer.id,
                ReorderRecommendation.active.is_(True),
            ))
            if recommendation is None:
                raise HTTPException(404, "Reorder recommendation not found.")
            product_id = recommendation.product_id
            quantity = quantity if quantity is not None else recommendation.suggested_packs
        if product_id in selections:
            raise HTTPException(422, "Each product may appear only once in a submission.")
        selections[product_id] = (quantity, item.recommendation_id, item.expected_unit_price)

    products = locked_products(session, selections)
    by_supplier = {}
    now = datetime.now(timezone.utc)
    for product_id, (quantity, recommendation_id, expected_price) in selections.items():
        product = products.get(product_id)
        validate_purchase(product, quantity)
        if product.supplier_id not in by_supplier:
            supplier = session.get(Business, product.supplier_id)
            by_supplier[product.supplier_id] = Order(
                payment_method=data.payment_method or "flex", advance_percent=supplier.advance_percent,
                credit_days=supplier.credit_days,
                retailer_id=retailer.id, supplier_id=product.supplier_id,
                request_id=data.request_id, request_hash=request_hash, status="pending",
            )
        snapshot = price_snapshot(product, quantity, now, retailer.area)
        if expected_price is not None and snapshot["unit_price"] != expected_price:
            raise HTTPException(409, "Prices have changed. Reopen your cart and review the new total.")
        by_supplier[product.supplier_id].items.append(OrderItem(
            product_id=product_id, recommendation_id=recommendation_id, quantity=quantity,
            **snapshot,
        ))

    orders = list(by_supplier.values())
    for order in orders:
        add_history(order, retailer, "order_placed")
    session.add_all(orders)
    session.flush()
    return orders


def edit_order(session, retailer, order, changes):
    supplier = session.get(Business, order.supplier_id, populate_existing=True)
    if order.status != "pending" or not supplier.verified or not supplier.allows_pending_edits:
        raise HTTPException(409, "This order cannot be edited under the current status and supplier policy.")
    order_items = {item.id: item for item in order.items}
    if len({change.item_id for change in changes}) != len(changes):
        raise HTTPException(422, "Each changed order item must appear only once.")
    if any(change.item_id not in order_items for change in changes):
        raise HTTPException(422, "A changed order item does not belong to this order.")
    edits = [change for change in changes if order_items[change.item_id].quantity != change.quantity]
    if not edits:
        return
    products = locked_products(session, [order_items[change.item_id].product_id for change in edits])
    now = datetime.now(timezone.utc)
    for change in edits:
        item = order_items[change.item_id]
        product = products[item.product_id]
        if product.supplier_id != order.supplier_id:
            raise HTTPException(409, "Product no longer belongs to this order's supplier.")
        validate_purchase(product, change.quantity)
        item.quantity = change.quantity
        for field, value in price_snapshot(product, change.quantity, now, retailer.area).items():
            setattr(item, field, value)
    add_history(order, retailer, "quantities_updated")
    session.flush()


def cancel_order(session, retailer, order):
    if order.status == "cancelled":
        return
    supplier = session.get(Business, order.supplier_id, populate_existing=True)
    if order.status != "pending" or not supplier.verified or not supplier.allows_pending_cancellations:
        raise HTTPException(409, "This order cannot be cancelled under the current status and supplier policy.")
    order.status = "cancelled"
    add_history(order, retailer, "order_cancelled")
    session.flush()

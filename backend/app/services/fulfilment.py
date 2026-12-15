from collections import Counter
from datetime import datetime, timezone

from fastapi import HTTPException

from app.services.catalogue import price_snapshot
from app.services import audit
from app.services.notifications import notify
from app.models.core import Replacement, StockAllocation
from app.services.orders import add_history, is_available_product, locked_products, request_fingerprint, validate_purchase


def update_fulfilment_status(order):
    if any(item.replacement and item.replacement.status == "pending" for item in order.items):
        order.status = "replacement_pending"
        return
    filled = [
        item.confirmed_packs + (
            item.replacement.quantity if item.replacement and item.replacement.status == "approved" else 0
        )
        for item in order.items
    ]
    if all(packs == item.quantity for packs, item in zip(filled, order.items)):
        order.status = "accepted"
    elif any(filled):
        order.status = "partially_fulfilled"
    else:
        order.status = "rejected"
        order.expected_delivery = None


def allocate(session, item, product, packs):
    if packs > product.available_packs:
        raise HTTPException(409, f"Product {product.id} has insufficient stock.")
    product.available_packs -= packs
    session.add(StockAllocation(item_id=item.id, product_id=product.id, packs=packs,
                                units_per_pack=product.units_per_pack))


def fulfil_order(session, supplier, order, data):
    fingerprint = request_fingerprint(data, lambda line: line["item_id"])
    if order.fulfilment_hash == fingerprint:
        return
    if order.status != "pending":
        raise HTTPException(409, "Only pending orders can receive a fulfilment decision.")
    decisions = {line.item_id: line for line in data.items}
    if len(decisions) != len(data.items) or decisions.keys() != {item.id for item in order.items}:
        raise HTTPException(422, "Include exactly one decision for each order item.")

    today = datetime.now(timezone.utc).date()
    requires_date = any(line.confirmed_packs or line.replacement for line in data.items)
    if requires_date and (data.expected_delivery is None or data.expected_delivery < today):
        raise HTTPException(422, "An expected delivery date of today or later is required.")
    if not requires_date and data.expected_delivery is not None:
        raise HTTPException(422, "A fully rejected order cannot have an expected delivery date.")

    reserved = Counter()
    for item in order.items:
        line = decisions[item.id]
        if line.confirmed_packs > item.quantity:
            raise HTTPException(422, "Confirmed packs cannot exceed the requested quantity.")
        if line.replacement and line.replacement.quantity > item.quantity - line.confirmed_packs:
            raise HTTPException(422, "Replacement packs cannot exceed the unconfirmed quantity.")
        if line.replacement and line.replacement.product_id == item.product_id:
            raise HTTPException(422, "A replacement must be a different product.")
        if line.confirmed_packs:
            reserved[item.product_id] += line.confirmed_packs

    product_ids = set(reserved) | {line.replacement.product_id for line in data.items if line.replacement}
    products = locked_products(session, product_ids)
    for product_id, packs in reserved.items():
        product = products[product_id]
        if product.supplier_id != order.supplier_id:
            raise HTTPException(409, "Product no longer belongs to this order's supplier.")
        if packs > product.available_packs:
            raise HTTPException(409, f"Product {product_id} has insufficient stock.")

    now = datetime.now(timezone.utc)
    for item in order.items:
        line = decisions[item.id]
        proposed = line.replacement
        if proposed is None:
            continue
        product = products.get(proposed.product_id)
        if not is_available_product(product) or product.supplier_id != supplier.id:
            raise HTTPException(404, "Replacement product not found in your catalogue.")
        validate_purchase(product, proposed.quantity)
        if proposed.quantity > product.available_packs - reserved[product.id]:
            raise HTTPException(409, "Replacement has insufficient stock after confirmed allocations.")
        item.replacement = Replacement(
            product_id=product.id, quantity=proposed.quantity, status="pending",
            **price_snapshot(product, proposed.quantity, now),
        )

    for item in order.items:
        item.confirmed_packs = decisions[item.id].confirmed_packs
        if item.confirmed_packs:
            allocate(session, item, products[item.product_id], item.confirmed_packs)
    order.expected_delivery = data.expected_delivery
    order.fulfilment_hash = fingerprint
    update_fulfilment_status(order)
    add_history(order, supplier, "fulfilment_recorded")
    session.flush()
    for item in order.items:
        if item.replacement:
            add_history(order, supplier, "replacement_proposed", f"Replacement {item.replacement.id}")
    audit.record(
        session,
        actor=supplier,
        action="order_fulfilled",
        record_type="order",
        record_id=order.id,
        after={"status": order.status},
    )
    notify(
        session,
        business_id=order.retailer_id,
        category="order_update",
        title=f"Order #{order.id} {order.status.replace('_', ' ')}",
        body=f"Supplier updated order #{order.id} status to {order.status}.",
        link=f"/orders/{order.id}",
        related_type="order",
        related_id=order.id,
    )
    session.flush()


def decide_replacement(session, retailer, order, replacement_id, decision):
    item = next((item for item in order.items
                 if item.replacement and item.replacement.id == replacement_id), None)
    if item is None:
        raise HTTPException(404, "Replacement proposal not found.")
    proposal = item.replacement
    target = "approved" if decision == "approve" else "rejected"
    if proposal.status == target:
        return
    if proposal.status != "pending" or order.status != "replacement_pending":
        raise HTTPException(409, "This replacement proposal already has a final decision.")

    if decision == "approve":
        product = locked_products(session, [proposal.product_id])[proposal.product_id]
        if not is_available_product(product) or product.supplier_id != order.supplier_id:
            raise HTTPException(409, "The proposed product is no longer available.")
        # Use the exact product, pack quantity and unit price shown on the proposal.
        # Stock is reserved only after consent, so another order may take it first.
        allocate(session, item, product, proposal.quantity)
    proposal.status = target
    update_fulfilment_status(order)
    add_history(order, retailer, f"replacement_{target}", f"Replacement {proposal.id}")
    audit.record(
        session,
        actor=retailer,
        action=f"replacement_{target}",
        record_type="order",
        record_id=order.id,
        after={"replacement_id": proposal.id, "order_status": order.status},
    )
    notify(
        session,
        business_id=order.supplier_id,
        category="order_update",
        title=f"Replacement {target} on order #{order.id}",
        body=f"Retailer {target} replacement #{proposal.id} for order #{order.id}.",
        link=f"/orders/{order.id}",
        related_type="order",
        related_id=order.id,
    )
    session.flush()


def record_delivery_stage(session, supplier, order, stage):
    """Delivery teammate integration. Pass an owned, locked order and commit with proof."""
    if (supplier.role != "supplier" or not supplier.verified or order.supplier_id != supplier.id):
        raise HTTPException(403, "A verified order supplier is required.")
    if stage == order.delivery_stage:
        return
    transitions = {
        "not_dispatched": ("on_route",),
        "on_route": ("arrived", "delivered_in_inspection"),
        "arrived": ("delivered_in_inspection",),
    }
    if order.status not in {"accepted", "partially_fulfilled"} or stage not in transitions.get(order.delivery_stage, ()):
        raise HTTPException(409, "Invalid delivery transition.")
    before_stage = order.delivery_stage
    order.delivery_stage = stage
    if stage == "delivered_in_inspection":
        order.status = "delivered"
    add_history(order, supplier, stage)
    audit.record(
        session,
        actor=supplier,
        action="delivery_stage_updated",
        record_type="order",
        record_id=order.id,
        before={"delivery_stage": before_stage},
        after={"delivery_stage": stage, "status": order.status},
    )
    notify(
        session,
        business_id=order.retailer_id,
        category="delivery_progress",
        title=f"Delivery update for order #{order.id}",
        body=f"Delivery stage is now {stage.replace('_', ' ')}.",
        link=f"/orders/{order.id}",
        related_type="order",
        related_id=order.id,
    )
    session.flush()

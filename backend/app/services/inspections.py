from fastapi import HTTPException
from sqlalchemy import select

from app.controllers.returns import save_inventory_receipt
from app.models.core import Business, Order, OrderItem, StockAllocation
from app.models.delivery import DeliveryProof
from app.models.invoicing import Invoice
from app.models.ledger import Inspection, InspectionLine
from app.models.returns import DeliveryReceipt
from app.models.routing import DeliveryPlan, DeliveryStop
from app.services import credit_policy
from app.views.returns import ReceiptInput


def order_for(session, order_id, actor, *, lock=False):
    query = select(Order).where(Order.id == order_id)
    if lock:
        query = query.with_for_update()
    order = session.scalar(query)
    if order is None:
        raise HTTPException(404, "Order not found.")
    if actor.role == "agent":
        inspection = session.get(Inspection, order_id)
        if not inspection or inspection.agent_id != actor.id:
            raise HTTPException(404, "Inspection not assigned to this agent.")
    elif actor.role != "admin" and actor.id not in (order.retailer_id, order.supplier_id):
        raise HTTPException(404, "Order not found.")
    return order


def inspection_for(session, order):
    inspection = session.get(Inspection, order.id)
    if inspection is None:
        raise HTTPException(409, "Assign an independent agent to the delivery stop first.")
    return inspection


def assign(session, order_id, admin, agent_id):
    stop = session.scalar(select(DeliveryStop).where(DeliveryStop.order_id == order_id))
    if not stop:
        raise HTTPException(409, "Create the supplier delivery stop first.")
    if agent_id:
        session.get(DeliveryPlan, stop.plan_id, with_for_update=True)
    order = order_for(session, order_id, admin, lock=True)
    agent = session.get(Business, agent_id) if agent_id else None
    if agent_id and (not agent or agent.role != "agent" or not agent.verified):
        raise HTTPException(422, "Select a provisioned delivery agent.")
    previous = session.get(Inspection, order_id)
    if previous:
        if previous.agent_id != agent_id:
            raise HTTPException(409, "This inspection already has an assigned agent.")
        return previous
    if session.scalar(select(Invoice.id).where(Invoice.supplier_order_id == order.id)):
        raise HTTPException(409, "This order already has a historical invoice.")
    inspection = Inspection(order_id=order.id, stop_id=stop.id, agent_id=agent_id, assigned_by=admin.id if agent_id else None)
    allocations = session.scalars(
        select(StockAllocation)
        .join(OrderItem)
        .where(OrderItem.order_id == order.id)
        .order_by(StockAllocation.id)
    ).all()
    items = {line.id: line for line in order.items}
    if not allocations or any(not a.units_per_pack for a in allocations):
        raise HTTPException(409, "Complete allocated quantities and pack sizes first.")
    for allocation in allocations:
        item = items[allocation.item_id]
        pricing = item if item.product_id == allocation.product_id else item.replacement
        if pricing is None or (
            pricing != item
            and (pricing.status != "approved" or pricing.product_id != allocation.product_id)
        ):
            raise HTTPException(409, "Allocation has no approved price.")
        inspection.lines.append(
            InspectionLine(
                allocation_id=allocation.id,
                expected=allocation.packs * allocation.units_per_pack,
                pack_size=allocation.units_per_pack,
                unit_pack_price=pricing.unit_price,
            )
        )
    session.add(inspection)
    session.flush()
    return inspection


def check_lines(inspection, supplied):
    keyed = {line.allocation_id: line for line in supplied}
    if len(keyed) != len(supplied) or set(keyed) != {line.allocation_id for line in inspection.lines}:
        raise HTTPException(422, "Include every allocated product exactly once.")
    return keyed


def witness(session, order, inspection, data):
    if order.delivery_stage != "delivered_in_inspection" or not session.get(DeliveryProof, order.id):
        raise HTTPException(409, "Record dispatch proof at the inspection stage first.")
    rows = check_lines(inspection, data.lines)
    for line in inspection.lines:
        row = rows[line.allocation_id]
        if not row.correct <= row.delivered <= line.expected:
            raise HTTPException(422, "Witness counts exceed delivered or allocated units.")
        if row.observation in ("correct", "refusal_witnessed") and row.correct != line.expected:
            raise HTTPException(422, "This observation requires complete, correct delivery.")
        if inspection.witnessed_at and (line.delivered, line.correct, line.observation) != (
            row.delivered,
            row.correct,
            row.observation,
        ):
            raise HTTPException(409, "Witness statement already finalized.")
        line.delivered, line.correct, line.observation = row.delivered, row.correct, row.observation
    if inspection.witnessed_at and inspection.witness_evidence != data.evidence:
        raise HTTPException(409, "Witness evidence already finalized.")
    inspection.witnessed_at = inspection.witnessed_at or credit_policy.now()
    inspection.witness_evidence = data.evidence


def proof_counts(session, inspection):
    proof = session.get(DeliveryProof, inspection.order_id)
    return (
        {(row["line_id"], row["product_id"]): row["units"] for row in proof.quantities} if proof else {}
    )


def finalize(session, order, inspection, retailer, data):
    from app.services.invoicing import generate_invoice

    if not inspection.witnessed_at or order.delivery_stage != "delivered_in_inspection":
        raise HTTPException(409, "The assigned agent must first complete the inspection.")
    rows = check_lines(inspection, data.lines)
    proof = proof_counts(session, inspection)
    for line in inspection.lines:
        row = rows[line.allocation_id]
        if row.accepted > line.expected or (row.reason == "accepted" and row.accepted != line.expected):
            raise HTTPException(422, "Provide a valid accepted count and discrepancy reason.")
        if inspection.confirmed_at and (line.accepted, line.retailer_reason) != (
            row.accepted,
            row.reason,
        ):
            raise HTTPException(409, "Receipt already finalized.")
        line.accepted, line.retailer_reason = row.accepted, row.reason
        allocation = session.get(StockAllocation, line.allocation_id)
        quantity = min(
            row.accepted, line.correct, proof.get((allocation.item_id, allocation.product_id), 0)
        )
        stock_receipt = session.scalar(
            select(DeliveryReceipt.id).filter_by(
                line_id=allocation.item_id, product_id=allocation.product_id
            )
        )
        if quantity and not stock_receipt:
            save_inventory_receipt(
                allocation.item_id,
                ReceiptInput(product_id=allocation.product_id, units=quantity),
                session,
                retailer,
                order,
            )
    if inspection.confirmed_at and inspection.retailer_evidence != data.evidence:
        raise HTTPException(409, "Receipt evidence already finalized.")
    inspection.confirmed_at = inspection.confirmed_at or credit_policy.now()
    inspection.retailer_evidence = data.evidence
    session.flush()
    return generate_invoice(session, retailer, order.id)


def billable_receipts(session, inspection, receipts):
    receipt_map = {(r.line_id, r.product_id): r for r in receipts}
    proof = proof_counts(session, inspection)
    billable = []
    for line in inspection.lines:
        allocation = session.get(StockAllocation, line.allocation_id)
        key = (allocation.item_id, allocation.product_id)
        eligible = min(line.accepted, line.correct, proof.get(key, 0))
        if eligible:
            receipt = receipt_map.get(key)
            if not receipt:
                raise HTTPException(409, "Eligible product is missing its inventory receipt.")
            billable.append((receipt, eligible))
    return billable


def inspection_view(session, order, inspection):
    lines = []
    proof = proof_counts(session, inspection)
    for line in inspection.lines:
        allocation = session.get(StockAllocation, line.allocation_id)
        item = session.get(OrderItem, allocation.item_id)
        confirmed = line.accepted is not None
        dispatched = proof.get((allocation.item_id, allocation.product_id), 0)
        eligible = min(line.correct, line.accepted, dispatched) if confirmed else 0
        disputed = max(line.correct, line.accepted) - eligible if confirmed else 0
        lines.append(
            {
                "allocation_id": line.allocation_id,
                "order_item_id": item.id,
                "product_id": allocation.product_id,
                "replacement": allocation.product_id != item.product_id,
                "requested_packs": item.quantity,
                "pack_size": line.pack_size,
                "expected_units": line.expected,
                "proof_units": dispatched,
                "delivered": line.delivered,
                "correct": line.correct,
                "accepted": line.accepted,
                "billable": eligible,
                "disputed": disputed,
                "missing": None if line.delivered is None else line.expected - line.delivered,
                "unacceptable": None if line.correct is None else line.delivered - line.correct,
                "observation": line.observation,
                "retailer_reason": line.retailer_reason,
                "unit_pack_price": line.unit_pack_price,
            }
        )
    status = "pending_inspection"
    if inspection.witnessed_at:
        status = "awaiting_retailer"
    if inspection.confirmed_at:
        status = "disputed" if any(row["disputed"] for row in lines) else "confirmed"
    return {
        "order_id": order.id,
        "stop_id": inspection.stop_id,
        "retailer_id": order.retailer_id,
        "supplier_id": order.supplier_id,
        "agent_id": inspection.agent_id,
        "assigned_at": inspection.assigned_at,
        "witnessed_at": inspection.witnessed_at,
        "confirmed_at": inspection.confirmed_at,
        "witness_evidence": inspection.witness_evidence,
        "retailer_evidence": inspection.retailer_evidence,
        "status": status,
        "lines": lines,
    }

from fastapi import APIRouter, HTTPException
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert

from app.core.auth import Database, Retailer, Supplier
from app.models.core import Order, OrderItem, Product, StockAllocation
from app.models.delivery import DeliveryProof
from app.models.inventory import StockBalance, StockMovement
from app.models.returns import DeliveryReceipt, ReturnCase
from app.services.catalogue import PathID
from app.services.inventory import movement
from app.services.orders import add_history
from app.views.returns import ReceiptInput, ReturnInput, ReturnView, Review, Settlement

router = APIRouter(tags=["Retailer deliveries and returns"])


def required(row, message):
    if row is None:
        raise HTTPException(404, message)
    return row


@router.post("/retailer/order-lines/{line_id}/receipt", status_code=201)
def confirm_receipt(line_id: PathID, data: ReceiptInput, session: Database, retailer: Retailer):
    order = required(session.scalar(select(Order).join(OrderItem).where(
        OrderItem.id == line_id, Order.retailer_id == retailer.id).with_for_update(of=Order)), "Order line not found")
    result = save_inventory_receipt(line_id, data, session, retailer, order)
    if order.payment_method != "flex":
        from app.controllers.purchases import routine
        count = session.scalar(select(func.count()).select_from(DeliveryReceipt).join(OrderItem).where(OrderItem.order_id==order.id))
        allocated = session.scalar(select(func.count()).select_from(StockAllocation).join(OrderItem).where(OrderItem.order_id==order.id))
        if count == allocated:
            routine(session, order, retailer)
    session.commit()
    return result


def save_inventory_receipt(line_id, data, session, retailer, order):
    if order.delivery_stage != "delivered_in_inspection":
        raise HTTPException(409, "Delivery has not reached inspection")
    allocation = required(session.scalar(select(StockAllocation).where(
        StockAllocation.item_id == line_id, StockAllocation.product_id == data.product_id)), "Allocated product not found")
    correction = (order.quantity_review or {}).get("adjustment") or {}
    if any((p.get("line"),p.get("product"))==(line_id,data.product_id) and data.units!=p["received"]
           for p in correction.get("lines",[correction])):
        raise HTTPException(409, "The shortage has already been settled.")
    receipt = session.scalar(select(DeliveryReceipt).filter_by(line_id=line_id, product_id=data.product_id))
    if receipt:
        if receipt.units != data.units:
            raise HTTPException(409, "Final receipt already recorded with a different count")
    else:
        product = session.get(Product, data.product_id)
        if not allocation.units_per_pack:
            raise HTTPException(409, "Original pack size must be confirmed for this legacy allocation")
        if data.units > allocation.packs * allocation.units_per_pack:
            raise HTTPException(422, "Count exceeds allocated units")
        proof = session.get(DeliveryProof, order.id)
        if proof:
            delivered = next((line["units"] for line in proof.quantities
                              if line["line_id"] == line_id and line["product_id"] == data.product_id), 0)
            if data.units > delivered:
                raise HTTPException(422, "Count exceeds recorded delivery. Report the discrepancy on this order.")
        keys = dict(store_id=str(retailer.id), sku_id=str(product.id))
        session.execute(insert(StockBalance).values(**keys, quantity=0, unit=product.unit).on_conflict_do_nothing(
            index_elements=["store_id", "sku_id"]))
        balance = session.scalar(select(StockBalance).filter_by(**keys).with_for_update())
        line = session.get(OrderItem,line_id)
        pricing = line if line.product_id==product.id else line.replacement
        move = movement(session, balance, data.units, "purchase_received")
        if pricing:
            move.unit_cost = pricing.unit_price / allocation.units_per_pack
        receipt = DeliveryReceipt(line_id=line_id, product_id=product.id, item_id=balance.item_id,
                                  units=data.units, pack_size=allocation.units_per_pack)
        session.add(receipt)
        add_history(order, retailer, "inventory_received", f"Line {line_id}, {data.units} units")
        session.flush()
    return {"receipt_id": receipt.id, "item_id": receipt.item_id, "units": receipt.units}


def used_quantity(session, **keys):
    return session.scalar(select(func.coalesce(func.sum(ReturnCase.quantity), 0)).filter_by(**keys)
                          .where(ReturnCase.status != "rejected"))


@router.get("/retailer/orders/{order_id}/receipts")
def receipts(order_id: PathID, session: Database, retailer: Retailer):
    required(session.scalar(select(Order.id).filter_by(id=order_id, retailer_id=retailer.id)), "Order not found")
    rows = session.scalars(select(DeliveryReceipt).join(OrderItem).where(OrderItem.order_id == order_id)
                           .order_by(DeliveryReceipt.id))
    return [dict(receipt_id=r.id, line_id=r.line_id, product_id=r.product_id, units=r.units,
                 item_id=r.item_id, pack_size=r.pack_size) for r in rows]


@router.get("/retailer/returnable-receipts")
def returnable_receipts(session: Database, retailer: Retailer):
    used = select(func.coalesce(func.sum(ReturnCase.quantity), 0)).where(
        ReturnCase.receipt_id == DeliveryReceipt.id, ReturnCase.status != "rejected").scalar_subquery()
    rows = session.execute(select(DeliveryReceipt, Order.id, Product.name, used)
        .join(OrderItem, DeliveryReceipt.line_id == OrderItem.id)
        .join(Order, Order.id == OrderItem.order_id)
        .join(Product, Product.id == DeliveryReceipt.product_id)
        .where(Order.retailer_id == retailer.id).order_by(DeliveryReceipt.id.desc()))
    return [dict(receipt_id=r.id, order_id=oid, line_id=r.line_id, units=r.units,
                 remaining=r.units-count, product_name=name)
            for r, oid, name, count in rows if r.units > count]


@router.post("/retailer/returns", status_code=201, response_model=ReturnView)
def open_return(data: ReturnInput, session: Database, retailer: Retailer):
    receipt = required(session.scalar(select(DeliveryReceipt).join(OrderItem).join(Order).where(
        DeliveryReceipt.id == data.receipt_id, Order.retailer_id == retailer.id
    ).with_for_update(of=DeliveryReceipt)), "Receipt not found")
    previous = session.scalar(select(ReturnCase).filter_by(receipt_id=receipt.id, request_id=data.request_id))
    if previous:
        if (previous.quantity, previous.reason, previous.requested_remedy, previous.damage_id) != (
            data.quantity, data.reason, data.remedy, data.damage_id
        ):
            raise HTTPException(409, "Request ID already used with different return details")
        return previous
    order = session.get(Order, session.get(OrderItem, receipt.line_id).order_id)
    correction = (order.quantity_review or {}).get("adjustment") or {}
    cap = receipt.units
    for part in correction.get("lines",[correction]):
        if (part.get("line"),part.get("product"))==(receipt.line_id,receipt.product_id):
            cap=min(cap,part["received"])
    if data.quantity + used_quantity(session, receipt_id=receipt.id) > cap:
        raise HTTPException(409, "Return quantity exceeds remaining received units")
    if data.damage_id:
        damage = required(session.scalar(select(StockMovement).filter_by(
            movement_id=data.damage_id, item_id=receipt.item_id, movement_type="damaged"
        ).with_for_update()), "Damage record not found")
        if data.quantity + used_quantity(session, damage_id=damage.movement_id) > -damage.quantity_change:
            raise HTTPException(409, "Return quantity exceeds unclaimed damaged units")
    case = ReturnCase(**data.model_dump(), requested_remedy=data.remedy, status="pending")
    session.add(case)
    session.flush()
    order = session.get(Order, session.get(OrderItem, receipt.line_id).order_id)
    add_history(order, retailer, "return_requested", f"Return {case.id}, line {receipt.line_id}, {case.quantity} units")
    session.commit()
    return case


def owned_cases(actor):
    owner = Order.retailer_id if actor.role == "retailer" else Order.supplier_id
    return select(ReturnCase, DeliveryReceipt, Order).join(
        DeliveryReceipt, ReturnCase.receipt_id == DeliveryReceipt.id).join(
        OrderItem, DeliveryReceipt.line_id == OrderItem.id).join(Order, OrderItem.order_id == Order.id).where(owner == actor.id)


def attach_adjustments(session, cases):
    from app.models.invoicing import InvoiceAdjustment
    by_id = {c.id: c for c in cases if c.status == "completed" and c.remedy in ("refund", "credit_note")}
    if by_id:
        for entry in session.scalars(select(InvoiceAdjustment).where(
                InvoiceAdjustment.return_case_id.in_(list(by_id)))):
            case = by_id[entry.return_case_id]
            case.adjusted = True
            case.refund_amount = entry.refund_amount
            case.refund_method = entry.refund_method
    return cases


@router.get("/supplier/returns", response_model=list[ReturnView])
def supplier_cases(session: Database, supplier: Supplier):
    from app.models.invoicing import Invoice
    cases = session.scalars(owned_cases(supplier).order_by(ReturnCase.id)).all()
    if "payments" not in session.info.get("staff_rights", ["payments"]):
        return cases
    eligible = [c for c in cases if c.status == "completed" and c.remedy in ("refund", "credit_note")]
    if eligible:
        invoices = dict(session.execute(select(Invoice.supplier_order_id, Invoice.id).where(
            Invoice.supplier_id == supplier.id, Invoice.supplier_order_id.in_([c.order_id for c in eligible]))).all())
        attach_adjustments(session, eligible)
        for case in eligible:
            if not getattr(case, "adjusted", False):
                case.adjustable_invoice = invoices.get(case.order_id)
    return cases


@router.get("/retailer/returns", response_model=list[ReturnView])
def retailer_cases(session: Database, retailer: Retailer):
    return attach_adjustments(session, session.scalars(owned_cases(retailer).order_by(ReturnCase.id)).all())


def transition(session, actor, case_id, expected):
    row = required(session.execute(owned_cases(actor).where(ReturnCase.id == case_id)
                                   .with_for_update(of=ReturnCase)).first(), "Return not found")
    if row[0].status != expected:
        raise HTTPException(409, f"Return must be {expected}")
    return row


@router.post("/supplier/returns/{case_id}/decision", response_model=ReturnView)
def decide(case_id: PathID, data: Review, session: Database, supplier: Supplier):
    case, _, order = transition(session, supplier, case_id, "pending")
    effective_remedy = data.remedy or case.remedy
    if (
        data.decision == "approve"
        and effective_remedy in {"refund", "credit_note"}
        and session.info.get("staff_pricing") is False
    ):
        raise HTTPException(403, "Pricing permission is required to approve refunds or credit notes.")
    case.status = "approved" if data.decision == "approve" else "rejected"
    if data.remedy and case.status == "approved":
        case.remedy = data.remedy
    case.decision_reason = data.reason
    add_history(order, supplier, f"return_{case.status}", f"Return {case.id}: {data.reason}")
    session.commit()
    return case


@router.post("/retailer/returns/{case_id}/handover", response_model=ReturnView)
def handover(case_id: PathID, session: Database, retailer: Retailer):
    case, receipt, order = transition(session, retailer, case_id, "approved")
    if case.damage_id is None:
        balance = session.get(StockBalance, receipt.item_id, with_for_update=True)
        movement(session, balance, -case.quantity, "return_handover")
    case.status = "handed_over"
    add_history(order, retailer, "return_handed_over", f"Return {case.id}")
    session.commit()
    return case


@router.post("/retailer/returns/{case_id}/settlement", response_model=ReturnView)
def settle(case_id: PathID, data: Settlement, session: Database, retailer: Retailer):
    case, receipt, order = transition(session, retailer, case_id, "handed_over")
    if case.remedy == "replacement":
        balance = session.get(StockBalance, receipt.item_id, with_for_update=True)
        movement(session, balance, case.quantity, "replacement_received")
    if data.method and case.remedy != "refund":
        raise HTTPException(422,"Choose a payment method only for refunds.")
    case.status = "completed"
    case.reference = data.reference
    add_history(order, retailer, "return_completed", f"Return {case.id}, {case.remedy}: {data.reference}")
    if data.method:
        from app.core.environment import registration_mode
        from app.services.invoicing import apply_adjustment
        from app.models.core import Business
        from app.models.invoicing import Invoice
        if registration_mode()!="demo" or "payments" not in session.info.get("staff_rights", ["payments"]):
            raise HTTPException(403,"Refund unavailable.")
        invoice_id = session.scalar(select(Invoice.id).filter_by(supplier_order_id=order.id))
        if not invoice_id:
            raise HTTPException(409,"Confirm delivery before requesting a refund.")
        session.flush()
        apply_adjustment(session,session.get(Business,order.supplier_id),invoice_id,case.id,data.method)
        return case
    session.commit()
    return case


@router.post("/retailer/returns/{case_id}/refund-received")
def received(case_id: PathID, session: Database, retailer: Retailer):
    from datetime import datetime, timezone
    from app.services.activity import notify
    if "payments" not in session.info.get("staff_rights",["payments"]):
        raise HTTPException(403,"Payment permission required.")
    case, _, order = transition(session, retailer, case_id, "completed")
    attach_adjustments(session,[case])
    if not getattr(case,"refund_amount",None):
        raise HTTPException(409,"Only processed refunds can be confirmed.")
    if not case.refund_received_at:
        case.refund_received_at=datetime.now(timezone.utc)
        add_history(order,retailer,"refund_received",f"Return #{case.id}")
        notify(session,order.supplier_id,"payments","returns","Refund received",f"ORD-{order.id:05d}",order_id=order.id)
        session.commit()
    return {"received":True}

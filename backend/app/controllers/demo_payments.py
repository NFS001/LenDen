"""Local simulation only. The retailer can never assert a real gateway confirmation."""
from datetime import UTC, datetime
from decimal import Decimal
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select

from app.controllers.ledger import Trader
from app.core.auth import Database, Retailer
from app.core.environment import registration_mode
from app.models.invoicing import Invoice, PaymentRecord
from app.models.ledger import Inspection
from app.services.orders import owned_order, order_view
from app.services.catalogue import PathID

router = APIRouter(prefix="/demo/orders", tags=["Simulated payments"])
PROVIDER = "lenden-simulator"


class Charge(BaseModel):
    model_config = ConfigDict(extra="forbid")
    channel: Literal["bKash","Nagad","Rocket","Visa","Mastercard"] = "bKash"
    request_id: UUID
    amount: Decimal = Field(gt=0, max_digits=16, decimal_places=2)
    phase: Literal["advance", "balance"]
    outcome: Literal["success", "failure"]


def require_demo():
    if registration_mode() != "demo":
        raise HTTPException(404, "Simulation unavailable")


def complete(session, order, invoice):
    check = session.get(Inspection, order.id)
    if not invoice or not check or not check.confirmed_at or not check.witnessed_at:
        return False
    from app.services.inspections import proof_counts
    from app.models.core import StockAllocation
    proof = proof_counts(session, check)
    adjustment = (order.quantity_review or {}).get("adjustment")
    for line in check.lines:
        allocation = session.get(StockAllocation, line.allocation_id)
        if adjustment and (allocation.item_id, allocation.product_id) == (adjustment["line"], adjustment["product"]):
            if (line.expected != adjustment["expected"] or
                    min(line.correct, line.accepted, proof.get((allocation.item_id, allocation.product_id), 0)) < adjustment["received"]):
                return False
            continue
        if not (line.expected == line.accepted == line.correct ==
                proof.get((allocation.item_id, allocation.product_id)) and
                line.observation == "correct" and line.retailer_reason == "accepted"):
            return False
    return bool(check.lines)


def simulated_records(session, order):
    return session.scalars(select(PaymentRecord).filter_by(
        supplier_order_id=order.id, supplier_id=order.supplier_id, retailer_id=order.retailer_id,
        provider=PROVIDER, is_test=True).order_by(PaymentRecord.id)).all()


def release(session, order, invoice):
    """Call under the order lock. Only settle complete, undisputed deliveries."""
    if (registration_mode() != "demo" or not invoice or order.cash.get("review")
            or order.status in ("cancelled", "rejected")
            or (invoice.supplier_order_id, invoice.retailer_id, invoice.supplier_id)
            != (order.id, order.retailer_id, order.supplier_id)):
        return
    records = [p for p in simulated_records(session, order) if p.confirmation_status == "test_confirmed"]
    pending = [p for p in records if not p.reconciled_at]
    if not pending or not complete(session, order, invoice):
        return
    if any(p.payment_phase == "advance" for p in pending):
        from app.models.complaints import Complaint
        if session.scalar(select(Complaint.complaint_id).where(
                Complaint.order_id == str(order.id),
                Complaint.status.in_(["open", "escalated", "pending_verification"]))):
            return
    if any(p.invoice_id not in (None, invoice.id) for p in records):
        return
    cash = Decimal(order.cash["retailer"]) if order.cash.get("matched") else Decimal(0)
    refunds = sum(a.refund_amount for a in invoice.adjustments)
    allowed = Decimal(((order.quantity_review or {}).get("adjustment") or {}).get("reduction", "0"))
    if invoice.paid_amount + sum(p.amount for p in records) + cash - refunds > invoice.net_total + allowed:
        return
    for payment in pending:
        payment.invoice_id = invoice.id
        payment.reconciled_at = datetime.now(UTC)
    session.flush()
    # The invoice may have loaded its payment collection before the link was saved.
    session.expire(invoice, ["payments"])


def reconcile_held(session):
    """Retry older confirmed orders on maintenance runs, skipping disputed or busy orders."""
    if registration_mode() != "demo":
        return
    from app.models.core import Order
    from app.models.complaints import Complaint
    from sqlalchemy import String, cast
    held = select(PaymentRecord.supplier_order_id).where(
        PaymentRecord.provider == PROVIDER, PaymentRecord.is_test.is_(True),
        PaymentRecord.confirmation_status == "test_confirmed", PaymentRecord.reconciled_at.is_(None))
    disputed = select(Complaint.order_id).where(Complaint.status.in_(["open","escalated","pending_verification"]))
    query = (select(Order, Invoice).join(Invoice, Invoice.supplier_order_id == Order.id)
             .where(Order.id.in_(held), cast(Order.id, String).not_in(disputed))
             .order_by(Order.id).with_for_update(of=Order, skip_locked=True))
    for order, invoice in session.execute(query):
        release(session, order, invoice)


def advance_invoice(order, payment):
    view = order_view(order)
    lines = []
    for item in view.items:
        for product, count in [(item, item.quantity if order.status == "pending" else item.confirmed_packs),
                               (item.replacement, item.replacement.quantity if item.replacement and
                                item.replacement.status == "approved" else 0)]:
            if count:
                lines.append(dict(name=product.product_name, packs=count, pack=product.pack_label,
                                  original=str(product.list_price),offer=product.offer_label,price=str(product.unit_price)))
    total = view.requested_total if order.status == "pending" else view.confirmed_total
    return dict(number=f"ADV-{payment.id:06d}", order_id=order.id, at=payment.confirmed_at.isoformat(),
                supplier=view.supplier_name, shop=view.retailer_name, channel=payment.channel,
                paid=str(payment.amount), due=str(max(Decimal(0), total-payment.amount)), total=str(total), lines=lines)


def summary(session, order):
    invoice = session.scalar(select(Invoice).filter_by(supplier_order_id=order.id))
    closed = order.status in ("cancelled", "rejected")
    ready = complete(session, order, invoice)
    view = order_view(order)
    total = (invoice.net_total - invoice.paid_amount if invoice else
             view.requested_total if order.status == "pending" else view.confirmed_total)
    records = simulated_records(session, order)
    paid = sum((p.amount for p in records if p.confirmation_status == "test_confirmed"), Decimal("0.00"))
    refunded = sum((a.refund_amount for a in invoice.adjustments), Decimal(0)) if invoice else Decimal(0)
    adjustment = (order.quantity_review or {}).get("adjustment") or {}
    refunded += Decimal(adjustment.get("refund", "0"))
    total += refunded
    due = max(total - paid, Decimal("0.00"))
    held = sum((p.amount for p in records if p.confirmation_status == "test_confirmed"
                and not p.reconciled_at), Decimal("0.00"))
    phase = None
    if not closed and due:
        if ready:
            phase = "balance"
        elif not invoice and not paid and order.delivery_stage == "not_dispatched" and order.status != "replacement_pending":
            phase = "advance"
    target = total if order.payment_method == "online" else (total * order.advance_percent / 100).quantize(Decimal("0.01"))
    if order.payment_method != "flex":
        if phase == "advance" and (order.status == "pending" or order.payment_method in ("cod","credit")):
            phase = None
        if phase == "balance" and order.payment_method not in ("advance_credit","credit"):
            phase = None
    cash_paid = Decimal(order.cash["retailer"]) if order.cash.get("matched") else Decimal(0)
    if ready and order.cash.get("matched") and due > cash_paid and not order.cash.get("review") and not closed:
        phase = "balance"
    remaining = max(Decimal(0), due - cash_paid)
    if invoice and registration_mode() == "demo":
        from app.services.account_balance import account_balance
        outstanding = account_balance(invoice, order)["balance_due"]
        remaining = max(Decimal(0), outstanding - held)
    if order.cash.get("review") or (invoice and held) or not remaining:
        phase = None
    # Cash reported before the shortage decision must still be independently confirmed.
    collection = due
    if adjustment and not order.cash.get("matched"):
        reported = order.cash.get("retailer") or order.cash.get("driver")
        if reported and Decimal(reported) <= due + Decimal(adjustment["reduction"]):
            collection = max(due, Decimal(reported))
    return dict(held=held, method=order.payment_method, cash_request=order.cash_request, cash=order.cash, target=target, paid=paid, cash_paid=cash_paid,
                cash_due=collection if order.payment_method in ("cod","advance_cod") and not closed else None,
                simulation=True, order_id=order.id, phase=phase,
                deadline=invoice.due_date if invoice else None, remaining=0 if closed else remaining,
                review=bool((invoice and (not ready or held)) or paid > total or (closed and paid)),
                payments=[dict(channel=p.channel, reference=p.payment_reference, amount=p.amount, phase=p.payment_phase,
                    status="Failed" if p.confirmation_status == "failed" else
                    "Cash received" if p.channel == "Cash" else "Released" if p.reconciled_at else "Refund pending" if closed else "Held")
                    for p in records])


@router.get("/{order_id}/payments")
def read(order_id: PathID, session: Database, actor: Trader):
    require_demo()
    return summary(session, owned_order(session, actor, order_id))


@router.post("/{order_id}/payments")
def pay(order_id: PathID, data: Charge, session: Database, retailer: Retailer):
    require_demo()
    order = owned_order(session, retailer, order_id, lock=True)
    reference = f"SIM-{order.id}-{data.request_id}"
    previous = session.scalar(select(PaymentRecord).filter_by(payment_reference=reference))
    status = "test_confirmed" if data.outcome == "success" else "failed"
    if previous:
        if previous.channel and previous.channel != data.channel:
            raise HTTPException(409, "Payment channel changed.")
        if (previous.provider, previous.is_test, previous.amount, previous.payment_phase,
            previous.confirmation_status) != (PROVIDER, True, data.amount, data.phase, status):
            raise HTTPException(409, "Request already processed with different details.")
        return summary(session, order)
    invoice = session.scalar(select(Invoice).filter_by(supplier_order_id=order.id).with_for_update())
    state = summary(session, order)
    if data.phase == "advance" and order.payment_method != "flex" and data.amount != state["target"]:
        raise HTTPException(409, "Pay the confirmed advance amount.")
    if state["phase"] != data.phase or data.amount > state["remaining"]:
        raise HTTPException(409, "Check the order stage and remaining amount.")
    if order.cash_request:
        raise HTTPException(409, "Cash confirmation is pending.")
    payment = PaymentRecord(supplier_order_id=order.id, retailer_id=order.retailer_id,
        supplier_id=order.supplier_id, provider=PROVIDER, payment_reference=reference,
        channel=data.channel, amount=data.amount, currency="BDT", payment_phase=data.phase, is_test=True,
        confirmation_status=status, confirmed_at=datetime.now(UTC) if status=="test_confirmed" else None)
    session.add(payment)
    session.flush()
    if data.phase == "advance" and payment.confirmed_at:
        order.advance_document = advance_invoice(order, payment)
    release(session, order, invoice)
    if invoice and status == "test_confirmed" and not payment.reconciled_at:
        raise HTTPException(409, "Payment could not be reconciled. Check the invoice.")
    result = summary(session, order)
    session.commit()
    return result

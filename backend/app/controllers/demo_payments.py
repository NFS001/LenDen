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
    for line in check.lines:
        allocation = session.get(StockAllocation, line.allocation_id)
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
    if order.cash.get("review") or registration_mode() != "demo" or not complete(session, order, invoice):
        return
    payments = [p for p in simulated_records(session, order) if p.confirmation_status == "test_confirmed"]
    if sum(p.amount for p in payments) > invoice.net_total - invoice.paid_amount:
        return
    for payment in payments:
        payment.invoice_id = invoice.id
        payment.reconciled_at = payment.reconciled_at or datetime.now(UTC)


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
    total += refunded
    due = max(total - paid, Decimal("0.00"))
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
    return dict(method=order.payment_method, cash_request=order.cash_request, cash=order.cash, target=target, paid=paid, cash_paid=cash_paid,
                cash_due=due if order.payment_method in ("cod","advance_cod") and not closed else None,
                simulation=True, order_id=order.id, phase=phase,
                deadline=invoice.due_date if invoice else None, remaining=0 if closed else max(Decimal(0),due-cash_paid),
                review=bool((invoice and not ready) or paid > total or (closed and paid)),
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
    result = summary(session, order)
    session.commit()
    return result

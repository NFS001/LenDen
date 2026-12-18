"""Settle an agreed shortage under the complaint and order locks."""
from datetime import datetime, timezone
from decimal import Decimal
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import select

from app.core.environment import registration_mode
from app.models.core import StockAllocation
from app.models.delivery import DeliveryProof
from app.models.inventory import StockBalance
from app.models.invoicing import Invoice
from app.models.ledger import Inspection, LedgerCorrection
from app.models.returns import DeliveryReceipt, ReturnCase
from app.services import inspections
from app.services.inventory import movement
from app.services.invoicing import recompute_invoice_status
from app.services.ledger import line_amount
from app.services.orders import add_history
from app.views.ledger import Receipt


def settle(session, order, case, claim, retailer):
    from app.controllers.demo_payments import release, simulated_records
    if order.delivery_stage != "delivered_in_inspection" or order.cash.get("review"):
        raise HTTPException(409, "Resolve delivery and cash discrepancies first.")
    proof = session.get(DeliveryProof, order.id)
    if not proof:
        raise HTTPException(409, "Delivery proof is required.")
    invoice = session.scalar(select(Invoice).filter_by(supplier_order_id=order.id).with_for_update())
    check = session.get(Inspection, order.id)
    if invoice and not check:
        raise HTTPException(409, "Review the existing invoice and inspection first.")
    if not check:
        check = inspections.assign(session, order.id, retailer, None)
    if check.agent_id and not check.confirmed_at:
        raise HTTPException(409, "Complete the assigned inspection first.")
    counts = inspections.proof_counts(session, check)
    accepted = []
    parts = {(p["line"],p["product"]):p for p in claim.get("lines",[claim])}
    targets = {}
    for line in check.lines:
        allocation = session.get(StockAllocation, line.allocation_id)
        key = (allocation.item_id, allocation.product_id)
        affected = key in parts
        units = parts[key]["received"] if affected else line.expected
        if affected:
            targets[key] = line
        if not invoice or affected:
            if not 0 <= units <= counts.get(key, -1) or units > line.expected:
                raise HTTPException(409, "The count exceeds delivery proof. Review the quantities.")
            receipt = session.scalar(select(DeliveryReceipt).filter_by(
                line_id=key[0], product_id=key[1]).with_for_update())
            if receipt and receipt.units != units:
                if (not affected or receipt.units < units or session.scalar(select(ReturnCase.id)
                        .where(ReturnCase.receipt_id == receipt.id, ReturnCase.status != "rejected"))):
                    raise HTTPException(409, "Review existing stock receipts and returns first.")
                balance = session.get(StockBalance, receipt.item_id, with_for_update=True)
                movement(session, balance, units - receipt.units, "return_handover",
                         shortage_case_id=case.complaint_id)
                if units:
                    receipt.units = units
                else:
                    # Original invoice lines still reference this receipt.
                    if not invoice:
                        session.delete(receipt)
                session.flush()
        if not invoice:
            line.delivered = counts[key]
            line.correct = units
            line.observation = "shortage" if affected else "correct"
            accepted.append(dict(allocation_id=line.allocation_id, accepted=units,
                                 reason="missing" if affected else "accepted"))
    if targets.keys()!=parts.keys() or any(t.expected!=parts[k]["expected"] for k,t in targets.items()):
        raise HTTPException(409, "Check the reported order line.")
    reason = f"Agreed shortage, complaint #{case.complaint_id}"
    now = datetime.now(timezone.utc)
    if invoice:
        for key,target in targets.items():
            part = parts[key]
            if session.scalar(select(LedgerCorrection.id).where(LedgerCorrection.order_id == order.id,
                    LedgerCorrection.kind == "accepted_units", LedgerCorrection.allocation_id == target.allocation_id,
                    LedgerCorrection.status != "rejected")):
                raise HTTPException(409, "Review the existing quantity correction.")
            previous = next((i.received_units for i in invoice.items if i.order_item_id == part["line"]
                             and i.product_id == part["product"]), 0)
            if previous < part["received"]:
                raise HTTPException(409, "Review the existing billed quantity.")
            if previous > part["received"]:
                delta = line_amount(target, part["received"]) - line_amount(target, previous)
                if invoice.net_total + delta < 0:
                    raise HTTPException(409, "Review earlier invoice adjustments.")
                session.add(LedgerCorrection(order_id=order.id, request_id=uuid4(), requester_id=retailer.id,
                    kind="accepted_units", allocation_id=target.allocation_id, previous_units=previous,
                    new_units=part["received"], reason=reason, decision_reason=reason,
                    resolved_by=claim["approved_by"], resolved_at=now, amount_change=delta, status="approved"))
                invoice.net_total += delta
                recompute_invoice_status(session, invoice)
    else:
        check.witnessed_at = proof.delivered_at
        check.witness_evidence = reason
        invoice = inspections.finalize(session, order, check, retailer, Receipt(evidence=reason, lines=accepted))
    report = dict(case=case.complaint_id, line=claim["line"], product=claim["product"],
                  received=claim["received"], expected=claim["expected"], at=now.isoformat(),
                  lines=list(parts.values()), reduction=str(sum(
                      line_amount(t,t.expected)-line_amount(t,parts[k]["received"]) for k,t in targets.items())))
    if any(line.accepted is None or line.correct is None for line in check.lines):
        raise HTTPException(409, "Review incomplete inspection counts.")
    case.status = "resolved"
    order.quantity_review = dict(claim, state="adjusted", adjustment=report)
    session.flush()
    release(session, order, invoice)
    if registration_mode() == "demo" and any(p.confirmation_status=="test_confirmed" and not p.reconciled_at
                                              for p in simulated_records(session,order)):
        raise HTTPException(409, "Review held payments before closing this complaint.")
    refund_excess(session, order, invoice)
    add_history(order, retailer, "shortage_adjusted", reason)
    return invoice


def refund_excess(session, order, invoice):
    from app.services.account_balance import account_balance
    review = order.quantity_review or {}
    adjustment = review.get("adjustment")
    if not adjustment or not invoice or adjustment.get("refund"):
        return
    excess = account_balance(invoice, order)["paid_amount"] - invoice.net_total
    if excess <= 0:
        return
    if registration_mode() != "demo" or excess > Decimal(adjustment["reduction"]):
        raise HTTPException(409, "Refund requires a payment review.")
    entry = dict(adjustment, refund=str(excess), refunded_at=datetime.now(timezone.utc).isoformat(),
                 reference=f"REF-{order.id}-{adjustment['case']}")
    order.quantity_review = dict(review, adjustment=entry)
    session.flush()

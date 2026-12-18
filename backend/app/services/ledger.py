from collections import defaultdict
from decimal import Decimal

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert

from app.models.complaints import Complaint
from app.models.core import Order, StockAllocation
from app.models.invoicing import Invoice, PaymentRecord
from app.models.ledger import (
    DeliveryReport,
    Inspection,
    LateIncident,
    LedgerCorrection,
    PaymentVerification,
)
from app.services import credit_policy as policy
from app.services.invoicing import ZERO, load_invoice, money, recompute_invoice_status


def approved_changes(session, order_id):
    return session.scalars(
        select(LedgerCorrection)
        .where(
            LedgerCorrection.order_id == order_id,
            LedgerCorrection.status == "approved",
            LedgerCorrection.kind == "accepted_units",
        )
        .order_by(LedgerCorrection.resolved_at, LedgerCorrection.id)
    ).all()


def line_amount(line, units):
    return money(line.unit_pack_price * Decimal(units) / line.pack_size)


def financials(session, invoice, at=None):
    at = at or policy.now()
    inspection = session.get(Inspection, invoice.supplier_order_id)
    eligible = bool(inspection and inspection.confirmed_at and invoice.due_date)
    charges = defaultdict(lambda: ZERO)
    disputed = ZERO
    order = session.get(Order,invoice.supplier_order_id)
    agreed = (order.quantity_review or {}).get("adjustment") or {}
    if eligible:
        item_units = {
            (item.order_item_id, item.product_id): item.received_units for item in invoice.items
        }
        by_line = defaultdict(list)
        for change in approved_changes(session, invoice.supplier_order_id):
            by_line[change.allocation_id].append(change)
        for line in inspection.lines:
            alloc = session.get(StockAllocation, line.allocation_id)
            units = item_units.get((alloc.item_id, alloc.product_id), 0)
            # A quantity reduction corrects the most recent charges on this line first.
            portions = [[invoice.due_date, line_amount(line, units)]]
            for change in by_line[line.allocation_id]:
                units = change.new_units
                delta = change.amount_change
                if delta > 0:
                    portions.append([change.due_date, delta])
                else:
                    remaining = -delta
                    for portion in reversed(portions):
                        removed = min(portion[1], remaining)
                        portion[1] -= removed
                        remaining -= removed
            for day, value in portions:
                charges[day] += value
            if any((alloc.item_id,alloc.product_id)==(p.get("line"),p.get("product")) for p in agreed.get("lines",[agreed])):
                continue
            disputed += max(
                ZERO, line_amount(line, max(line.correct, line.accepted)) - line_amount(line, units)
            )

    payments = [p for p in invoice.payments if p.confirmation_status == "verified" and not p.is_test]
    # Keep the provider timestamp immutable. Approved bank evidence can correct its effective date.
    changes = session.scalars(
        select(LedgerCorrection)
        .filter_by(order_id=invoice.supplier_order_id, status="approved", kind="payment_time")
        .order_by(LedgerCorrection.resolved_at, LedgerCorrection.id)
    )
    corrected_times = {change.payment_id: change.payment_at for change in changes}
    credits = [(corrected_times.get(p.id, p.confirmed_at or p.created_at), p.amount) for p in payments]
    credits.extend((a.created_at, a.amount) for a in invoice.adjustments)
    total_credits = sum((value for _, value in credits), ZERO)
    matured = ZERO
    late = False
    first_unpaid = None
    upcoming = None
    cumulative = ZERO
    for day, value in sorted(charges.items()):
        boundary = policy.deadline(day)
        cumulative += value
        if cumulative > total_credits and upcoming is None:
            upcoming = boundary
        if at <= boundary:
            continue
        matured = cumulative
        timely_credits = sum((amount for when, amount in credits if when <= boundary), ZERO)
        if matured > timely_credits:
            late = True
        if matured > total_credits and first_unpaid is None:
            first_unpaid = boundary
    outstanding = max(ZERO, money(invoice.net_total - invoice.paid_amount))
    review = order.quantity_review or {}
    hold = ZERO
    if review.get("amount") and session.scalar(select(Complaint.complaint_id).where(
            Complaint.complaint_id==review["case"],Complaint.status.in_(["open","escalated"]))):
        hold = min(outstanding,Decimal(review["amount"]))
        disputed += hold
    overdue = min(max(ZERO,outstanding-hold), max(ZERO, matured - total_credits))
    return {
        "invoice_id": invoice.id,
        "invoice_number": invoice.invoice_number,
        "order_id": invoice.supplier_order_id,
        "retailer_id": invoice.retailer_id,
        "supplier_id": invoice.supplier_id,
        "currency": invoice.currency,
        "issued_at": invoice.issued_at,
        "original_deadline": policy.deadline(invoice.due_date) if invoice.due_date else None,
        "next_unpaid_deadline": upcoming,
        "total": invoice.net_total,
        "verified_paid": invoice.paid_amount,
        "outstanding": outstanding,
        "overdue_amount": overdue,
        "disputed_amount": disputed,
        "credit_due": max(ZERO, invoice.paid_amount - invoice.net_total),
        "historical_late": late and (not hold or overdue>0),
        "active_hold":hold,
        "overdue_days": (
            at.astimezone(policy.DHAKA).date() - first_unpaid.astimezone(policy.DHAKA).date()
        ).days
        if first_unpaid and overdue
        else 0,
        "status": "overdue" if overdue else invoice.status,
        "inspection_verified": eligible,
    }


def reconcile_late(session, invoice):
    facts = financials(session, invoice)
    if facts["historical_late"]:
        stmt = insert(LateIncident).values(invoice_id=invoice.id, active=True)
        session.execute(stmt.on_conflict_do_update(index_elements=["invoice_id"], set_={"active": True}))
    else:
        incident = session.get(LateIncident, invoice.id)
        if incident:
            incident.active = False
    return facts


def record_payment(session, invoice_id, actor, data):
    invoice = load_invoice(session, invoice_id, lock=True)
    if not invoice:
        raise HTTPException(404, "Invoice not found.")
    if not financials(session, invoice)["inspection_verified"]:
        raise HTTPException(409, "Manual verification requires a finalized inspected invoice.")
    # A shared unique provider reference can arrive concurrently for two different invoices.
    from sqlalchemy import func

    session.execute(select(func.pg_advisory_xact_lock(func.hashtextextended(data.reference, 0))))
    existing = session.scalar(
        select(PaymentRecord).where(PaymentRecord.payment_reference == data.reference)
    )
    if existing:
        audit = session.get(PaymentVerification, existing.id)
        if (
            existing.invoice_id != invoice.id
            or existing.amount != data.amount
            or not audit
            or audit.evidence != data.evidence
            or audit.verified_by != actor.id
            or existing.confirmation_status != "verified"
        ):
            raise HTTPException(409, "Payment reference already used.")
        return existing
    if data.amount > invoice.net_total - invoice.paid_amount:
        raise HTTPException(409, "Payment exceeds outstanding amount.")
    payment = PaymentRecord(
        invoice_id=invoice.id,
        supplier_order_id=invoice.supplier_order_id,
        retailer_id=invoice.retailer_id,
        supplier_id=invoice.supplier_id,
        amount=data.amount,
        payment_reference=data.reference,
        provider="manual_bank",
        payment_phase="instalment",
        currency="BDT",
        is_test=False,
        confirmation_status="verified",
        confirmed_at=policy.now(),
        reconciled_at=policy.now(),
    )
    session.add(payment)
    session.flush()
    session.add(PaymentVerification(payment_id=payment.id, verified_by=actor.id, evidence=data.evidence))
    recompute_invoice_status(session, invoice)
    return payment


def reputation(session, business, *, include_orders=False):
    counts = defaultdict(int)
    reports = session.scalars(
        select(DeliveryReport)
        .join(Complaint)
        .where(DeliveryReport.accused_id == business.id, Complaint.status == "verified")
    )
    denials = set()
    for report in reports:
        if report.category == "receipt_denial":
            denials.add(report.order_id)
        else:
            counts[report.category] += 1
    if business.role == "retailer":
        denials.update(session.scalars(select(Order.id).where(Order.retailer_id==business.id,
            Order.quantity_review["state"].as_string()=="verified")))
    if denials:
        counts["receipt_denial"] = len(denials)
    if business.role == "retailer":
        for invoice in session.scalars(select(Invoice).where(Invoice.retailer_id == business.id)):
            if financials(session, invoice)["historical_late"]:
                counts["late_payment"] += 1
    rating = max(0, 100 - sum(policy.PENALTIES[k] * v for k, v in counts.items()))
    serious = bool(counts.get("receipt_denial"))
    flag = "green" if rating >= policy.GREEN_MIN else "yellow" if rating >= policy.YELLOW_MIN else "red"
    warning = "Good standing."
    if serious:
        warning = "Possible fraud — verified receipt discrepancy and refusal."
        if include_orders or any(session.get(Order,oid).quantity_review for oid in denials):
            warning = "Verified delivery dispute"
    elif flag == "yellow":
        warning = (
            "Caution — late-payment history."
            if business.role == "retailer"
            else "Caution — verified delivery issues."
        )
    elif flag == "red":
        warning = (
            "High risk — repeated late payments."
            if business.role == "retailer"
            else "High risk — repeated verified delivery issues."
        )
    return {
        "business_id": business.id,
        "business_name": business.name,
        "rating": rating,
        "flag": flag,
        "warning": warning,
        "categories": sorted(counts),
        "serious_receipt_warning": serious,
        **({"denial_orders":sorted(denials)} if include_orders else {}),
    }

from fastapi import HTTPException
from sqlalchemy import func, select

from app.models.complaints import Complaint, ComplaintDecision
from app.models.core import OrderItem, StockAllocation
from app.models.invoicing import Invoice, PaymentRecord
from app.models.ledger import DeliveryReport, LedgerCorrection
from app.models.returns import DeliveryReceipt, ReturnCase
from app.services import credit_policy as policy
from app.services.inspections import inspection_for, proof_counts
from app.services.invoicing import ZERO, load_invoice, recompute_invoice_status
from app.services.ledger import approved_changes, line_amount


def report_decision(session, report, status, reason, actor=None):
    report.case.status = status
    session.add(
        ComplaintDecision(
            complaint_id=report.complaint_id,
            status=status,
            reason=reason,
            actor_role=actor.role if actor else "system",
            actor_id=str(actor.id) if actor else "inspection",
        )
    )
    session.flush()


def evidence_supports(session, order, inspection, report):
    if not inspection.witnessed_at or not inspection.confirmed_at:
        return False
    if report.category == "supplier_fault":
        supported = {
            "shortage": "missing",
            "incorrect": "incorrect",
            "damaged": "damaged",
            "substitution": "incorrect",
        }
        proof = proof_counts(session, inspection)
        for line in inspection.lines:
            alloc = session.get(StockAllocation, line.allocation_id)
            if (
                proof.get((alloc.item_id, alloc.product_id)) == line.delivered
                and line.correct == line.accepted < line.expected
                and supported.get(line.observation) == line.retailer_reason
            ):
                return True
        return False
    proof = proof_counts(session, inspection)
    for line in inspection.lines:
        allocation = session.get(StockAllocation, line.allocation_id)
        if (
            line.correct != line.expected
            or proof.get((allocation.item_id, allocation.product_id)) != line.correct
            or line.retailer_reason not in {"accepted", "refused_receipt"}
        ):
            return False
    explicit = any(
        line.observation == "refusal_witnessed"
        and line.retailer_reason == "refused_receipt"
        and line.accepted < line.correct
        for line in inspection.lines
    )
    open_case = session.scalar(
        select(Complaint.complaint_id)
        .where(
            Complaint.order_id == str(order.id),
            Complaint.complaint_id != report.complaint_id,
            Complaint.status.in_(["open", "escalated", "pending_verification"]),
        )
        .limit(1)
    )
    return_case = session.scalar(
        select(ReturnCase.id)
        .join(DeliveryReceipt)
        .join(OrderItem)
        .where(OrderItem.order_id == order.id, ReturnCase.status != "rejected")
        .limit(1)
    )
    correction = session.scalar(
        select(LedgerCorrection.id)
        .where(
            LedgerCorrection.order_id == order.id,
            LedgerCorrection.status.in_(["pending", "approved"]),
            LedgerCorrection.kind == "accepted_units",
        )
        .limit(1)
    )
    return explicit and not open_case and not return_case and not correction


def evaluate_denial(session, order, inspection):
    report = session.scalar(
        select(DeliveryReport).where(
            DeliveryReport.order_id == order.id, DeliveryReport.category == "receipt_denial"
        )
    )
    if (
        report
        and report.case.status == "pending_verification"
        and evidence_supports(session, order, inspection, report)
    ):
        report_decision(
            session,
            report,
            "verified",
            "Assigned agent witnessed full correct delivery and explicit refusal; retailer recorded refusal. Dispatch proof agrees.",
        )


def file_report(session, order, actor, data):
    inspection = inspection_for(session, order)
    if order.delivery_stage != "delivered_in_inspection":
        raise HTTPException(409, "Delivery must reach inspection before reporting.")
    existing = session.scalar(select(DeliveryReport).filter_by(order_id=order.id, reporter_id=actor.id))
    if existing:
        return existing
    category = "supplier_fault" if actor.role == "retailer" else "receipt_denial"
    case = Complaint(
        order_id=str(order.id),
        store_id=str(order.retailer_id),
        supplier_id=str(order.supplier_id),
        description=data.description,
        status="pending_verification",
    )
    session.add(case)
    session.flush()
    report = DeliveryReport(
        complaint_id=case.complaint_id,
        case=case,
        order_id=order.id,
        reporter_id=actor.id,
        accused_id=order.supplier_id if actor.role == "retailer" else order.retailer_id,
        category=category,
        evidence=data.evidence,
    )
    session.add(report)
    session.flush()
    evaluate_denial(session, order, inspection)
    return report


def resolve_report(session, order, report, actor, decision):
    result = "verified" if decision.approve else "rejected"
    if report.case.status == result:
        prior = report.case.decisions[-1]
        if (
            prior.actor_id == str(actor.id)
            and prior.actor_role == actor.role
            and prior.reason == decision.reason
        ):
            return
        raise HTTPException(409, "A different decision already finalized this report.")
    if report.case.status != "pending_verification":
        raise HTTPException(409, "Use a correction to change a finalized report.")
    if decision.approve and not evidence_supports(
        session, order, inspection_for(session, order), report
    ):
        raise HTTPException(409, "The independent evidence does not establish the reported discrepancy.")
    report_decision(session, report, result, decision.reason, actor)


def current_units(session, invoice, line):
    allocation = session.get(StockAllocation, line.allocation_id)
    units = next(
        (
            i.received_units
            for i in invoice.items
            if (i.order_item_id, i.product_id) == (allocation.item_id, allocation.product_id)
        ),
        0,
    )
    for change in approved_changes(session, invoice.supplier_order_id):
        if change.allocation_id == line.allocation_id:
            units = change.new_units
    return units


def correction_target(session, order, actor, data):
    if data.kind == "overturn_report":
        report = session.get(DeliveryReport, data.report_id)
        if not report or report.order_id != order.id:
            raise HTTPException(404, "Report not found.")
        if report.case.status != "verified":
            raise HTTPException(409, "Only a verified report can be overturned.")
        return None
    invoice = session.scalar(
        select(Invoice).where(Invoice.supplier_order_id == order.id).with_for_update()
    )
    if not invoice:
        raise HTTPException(409, "Inspection invoice required.")
    if data.kind in {"void_payment", "payment_time"}:
        payment = session.get(PaymentRecord, data.payment_id)
        if not payment or payment.invoice_id != invoice.id:
            raise HTTPException(404, "Payment not found.")
        if payment.is_test or payment.confirmation_status != "verified":
            raise HTTPException(409, "Payment is not an active verified payment.")
        if data.kind == "payment_time" and (
            data.payment_at > policy.now() or data.payment_at < order.created_at
        ):
            raise HTTPException(
                422, "Bank confirmation must fall between order placement and the current time."
            )
        return None
    if actor.id != order.retailer_id:
        raise HTTPException(403, "Only the retailer can submit a revised receipt quantity.")
    inspection = inspection_for(session, order)
    line = next((line for line in inspection.lines if line.allocation_id == data.allocation_id), None)
    if not line:
        raise HTTPException(404, "Inspection line not found.")
    allocation = session.get(StockAllocation, line.allocation_id)
    delivered = proof_counts(session, inspection).get((allocation.item_id, allocation.product_id), 0)
    if line.correct is None or data.new_units > min(line.correct, delivered):
        raise HTTPException(422, "Revised acceptance exceeds independently supported units.")
    if session.scalar(
        select(ReturnCase.id)
        .join(DeliveryReceipt)
        .where(
            DeliveryReceipt.line_id == allocation.item_id,
            DeliveryReceipt.product_id == allocation.product_id,
            ReturnCase.status != "rejected",
        )
        .limit(1)
    ):
        raise HTTPException(409, "Resolve this line through the existing return settlement.")
    previous = current_units(session, invoice, line)
    if previous == data.new_units:
        raise HTTPException(409, "No quantity change requested.")
    return previous


def request_correction(session, order, actor, data):
    session.execute(
        select(func.pg_advisory_xact_lock(func.hashtextextended(str(data.request_id), actor.id)))
    )
    previous = session.scalar(
        select(LedgerCorrection).filter_by(requester_id=actor.id, request_id=data.request_id)
    )
    if previous:
        if previous.order_id != order.id or any(
            getattr(previous, k) != v for k, v in data.model_dump().items()
        ):
            raise HTTPException(409, "Correction request ID already used.")
        return previous
    inspection_for(session, order)
    units = correction_target(session, order, actor, data)
    correction = LedgerCorrection(
        order_id=order.id, requester_id=actor.id, previous_units=units, **data.model_dump()
    )
    session.add(correction)
    session.flush()
    return correction


def resolve_correction(session, order, row, actor, decision):
    status = "approved" if decision.approve else "rejected"
    if row.status != "pending":
        if row.status == status and row.decision_reason == decision.reason:
            return
        raise HTTPException(409, "Correction already finalized.")
    now = policy.now()
    if decision.approve:
        from app.models.core import Business

        previous = correction_target(session, order, session.get(Business, row.requester_id), row)
        if previous != row.previous_units:
            raise HTTPException(409, "Correction was based on an outdated accepted quantity.")
        if row.kind == "overturn_report":
            report_decision(
                session, session.get(DeliveryReport, row.report_id), "overturned", decision.reason, actor
            )
        else:
            invoice_id = session.scalar(select(Invoice.id).where(Invoice.supplier_order_id == order.id))
            invoice = load_invoice(session, invoice_id, lock=True)
            if row.kind == "void_payment":
                session.get(PaymentRecord, row.payment_id).confirmation_status = "reversed"
            elif row.kind == "accepted_units":
                line = next(
                    l
                    for l in inspection_for(session, order).lines
                    if l.allocation_id == row.allocation_id
                )
                row.amount_change = line_amount(line, row.new_units) - line_amount(line, previous)
                row.due_date = policy.due_date(now) if row.amount_change > 0 else None
                invoice.net_total = max(ZERO, invoice.net_total + row.amount_change)
            row.status, row.resolved_at = status, now
            recompute_invoice_status(session, invoice)
    row.status, row.resolved_at, row.resolved_by, row.decision_reason = (
        status,
        now,
        actor.id,
        decision.reason,
    )
    session.flush()

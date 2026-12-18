"""Read-only queues. Never infer a cash confirmation or a dispute decision."""
from collections import Counter, defaultdict
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.orm import selectinload, load_only

from app.models.complaints import Complaint
from app.models.core import Order, OrderItem
from app.models.invoicing import Invoice, PaymentRecord, InvoiceAdjustment
from app.models.ledger import LedgerCorrection
from app.models.returns import ReturnCase, DeliveryReceipt
from app.models.routing import DeliveryStop
from app.services.account_balance import account_balance


def books():
    return select(Order,Invoice).outerjoin(Invoice,Invoice.supplier_order_id==Order.id).options(
        load_only(Order.id,Order.supplier_id,Order.retailer_id,Order.quantity_review,Order.cash,
                  Order.status,Order.delivery_stage,Order.payment_method,Order.advance_document),
        selectinload(Invoice.adjustments),selectinload(Invoice.payments)).order_by(Order.id.desc())


def tasks(session,actor):
    from app.services.restock import restock_candidates,local_restock
    from app.controllers.returns import owned_cases
    retail=actor.role=="retailer"
    rights=session.info.get("staff_rights",["payments","orders","delivery","inventory"])
    result=defaultdict(list)
    def add(label,page,ref):
        result[label].append(dict(page=page,ref=ref))
    if retail and "inventory" in rights:
        for _,_,_,balance,*_ in restock_candidates(session,actor):
            if balance is not None:
                add("Restock needed","inventory",balance.item_id)
        for balance,_ in local_restock(session,actor):
            add("Restock needed","inventory",balance.item_id)
    if "orders" in rights:
        owner=Complaint.store_id if retail else Complaint.supplier_id
        for c in session.scalars(select(Complaint).where(owner==str(actor.id),Complaint.status!="resolved")):
            add("Open complaints","complaints",c.complaint_id)
        query=owned_cases(actor).outerjoin(InvoiceAdjustment,InvoiceAdjustment.return_case_id==ReturnCase.id)
        for case,_,_,amount in session.execute(query.add_columns(InvoiceAdjustment.refund_amount)):
            if retail and amount and not case.refund_received_at and "payments" in rights:
                add("Confirm refund received","returns",case.id)
            elif (retail and case.status in ("approved","handed_over")) or (not retail and case.status=="pending"):
                add("Review returns","returns",case.id)
    owner=Order.retailer_id if retail else Order.supplier_id
    query=books().where(owner==actor.id,Order.status.not_in(["cancelled","rejected"]))
    for o,inv,stop in session.execute(query.outerjoin(DeliveryStop,DeliveryStop.order_id==Order.id)
                                      .add_columns(DeliveryStop.order_id)):
        cash=o.cash or {}
        adjustment=(o.quantity_review or {}).get("adjustment") or {}
        if o.status=="pending" and not retail and "orders" in rights:
            add("Incoming orders","incoming",o.id)
        elif retail and o.status=="replacement_pending" and "orders" in rights:
            add("Review replacement","order",o.id)
        elif retail and o.delivery_stage in ("arrived","delivered_in_inspection") and not inv and "delivery" in rights:
            add("Check delivery","order",o.id)
        elif o.status=="accepted" and not stop and "delivery" in rights:
            if o.payment_method in ("online","advance_cod","advance_credit") and not o.advance_document:
                if retail and "payments" in rights:
                    add("Payment required","order",o.id)
            elif not retail:
                add("Assign a driver","delivery",o.id)
        if "payments" not in rights:
            continue
        if retail and adjustment.get("refund") and not adjustment.get("received_at"):
            add("Confirm refund received","order",o.id)
        if cash.get("review"):
            add("Cash discrepancy","order",o.id)
        elif not retail and inv and cash.get("matched") and not cash.get("settled"):
            add("Confirm driver handover","order",o.id)
        elif inv and account_balance(inv,o)["balance_due"]:
            if not cash.get("matched") and ("retailer" in cash or "driver" in cash):
                add("Cash awaiting confirmation","order",o.id)
            elif any(p.is_test and p.confirmation_status=="test_confirmed" and not p.reconciled_at for p in inv.payments):
                add("Awaiting settlement","order",o.id)
            else:
                add("Outstanding invoices","order",o.id)
    return result


def health(session):
    from app.controllers.demo_payments import PROVIDER
    pending=defaultdict(Decimal)
    for oid,sid,rid,amount in session.execute(select(PaymentRecord.supplier_order_id,PaymentRecord.supplier_id,
            PaymentRecord.retailer_id,PaymentRecord.amount).where(PaymentRecord.provider==PROVIDER,
            PaymentRecord.is_test.is_(True),PaymentRecord.confirmation_status=="test_confirmed",
            PaymentRecord.reconciled_at.is_(None))):
        pending[oid,sid,rid]+=amount
    cases={c.complaint_id:c for c in session.scalars(select(Complaint))}
    repeated=Counter(c.store_id for c in cases.values() if c.status!="resolved")
    corrections=defaultdict(Decimal)
    for oid,delta in session.execute(select(LedgerCorrection.order_id,LedgerCorrection.amount_change)
            .where(LedgerCorrection.status=="approved",LedgerCorrection.kind=="accepted_units")):
        corrections[oid]+=delta or 0
    unclaimed=set(session.scalars(select(InvoiceAdjustment.supplier_order_id).join(ReturnCase,
        ReturnCase.id==InvoiceAdjustment.return_case_id).where(InvoiceAdjustment.refund_amount>0,
        ReturnCase.refund_received_at.is_(None))))
    missing=set(session.scalars(select(OrderItem.order_id).join(DeliveryReceipt,DeliveryReceipt.line_id==OrderItem.id)
        .join(ReturnCase,ReturnCase.receipt_id==DeliveryReceipt.id)
        .outerjoin(InvoiceAdjustment,InvoiceAdjustment.return_case_id==ReturnCase.id)
        .where(ReturnCase.status=="completed",ReturnCase.remedy.in_(["refund","credit_note"]),InvoiceAdjustment.id.is_(None))))
    receipts=dict(session.execute(select(DeliveryReceipt.id,DeliveryReceipt.units)).all())
    rows=[]
    query=books().where(Order.delivery_stage=="delivered_in_inspection").options(selectinload(Invoice.items))
    for order,invoice in session.execute(query):
        r=order.quantity_review or {}
        case=cases.get(r.get("case"))
        held=pending[order.id,order.supplier_id,order.retailer_id]
        issues=[]
        cash=order.cash or {}
        legacy=case and case.status=="resolved" and r.get("state") in ("reported","claim_upheld")
        if legacy:
            issues.append("Closed claim without adjustment")
        elif case and case.status!="resolved":
            issues.append("Confirm adjusted delivery" if r.get("state")=="approved" else "Review missing units")
        if repeated[str(order.retailer_id)]>=3 and case and case.status!="resolved":
            issues.append("Multiple open complaints")
        if not invoice:
            issues.append("Waiting for delivery confirmation")
        else:
            expected=sum(i.line_total for i in invoice.items)+corrections[order.id]-sum(a.amount for a in invoice.adjustments)
            if expected!=invoice.net_total or invoice.gross_amount-invoice.discount_amount!=invoice.subtotal_amount:
                issues.append("Check invoice totals")
            if account_balance(invoice,order)["status"]=="overpaid":
                issues.append("Check overpayment")
            agreed=r.get("adjustment") or {}
            corrected={(line.get("line"),line.get("product")):line.get("received")
                       for line in agreed.get("lines",[agreed])}
            if any(receipts.get(i.receipt_id)!=corrected.get((i.order_item_id,i.product_id),i.received_units)
                   for i in invoice.items):
                issues.append("Check stock receipts")
        adjustment=r.get("adjustment") or {}
        if order.id in missing:
            issues.append("Return awaiting invoice adjustment")
        if order.id in unclaimed or (adjustment.get("refund") and not adjustment.get("received_at")):
            issues.append("Refund awaiting receipt")
        if cash.get("review"):
            issues.append("Cash discrepancy")
        elif cash.get("matched") and not cash.get("settled"):
            issues.append("Awaiting supplier handover")
        elif not cash.get("matched"):
            if "retailer" in cash:
                issues.append("Waiting for driver confirmation")
            elif "driver" in cash:
                issues.append("Waiting for retailer confirmation")
        if held or issues:
            rows.append(dict(id=order.id,issues=issues,held=held,reopen=r["case"] if legacy else None))
    return rows

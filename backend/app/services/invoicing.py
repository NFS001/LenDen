from datetime import datetime, timezone
from datetime import timedelta
from decimal import ROUND_HALF_UP, Decimal

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import selectinload

from app.models.core import Business, Order, OrderItem
from app.services.account_balance import account_balance
from app.models.invoicing import Invoice, InvoiceAdjustment, InvoiceItem, PaymentRecord
from app.models.returns import DeliveryReceipt, ReturnCase
from app.services.orders import owned_order
from app.views.invoicing import (
    InstalmentReceiptView,
    InvoiceAdjustmentView,
    InvoiceItemView,
    InvoicePage,
    InvoiceView,
    PaymentRecordSummary,
)

CENT = Decimal("0.01")
ZERO = Decimal("0.00")
INVOICE_DETAILS = (
    selectinload(Invoice.items),
    selectinload(Invoice.adjustments),
    selectinload(Invoice.payments),
)


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def money(value) -> Decimal:
    return Decimal(value or 0).quantize(CENT, rounding=ROUND_HALF_UP)


def load_invoice(session, invoice_id, *, lock=False):
    query = (
        select(Invoice)
        .where(Invoice.id == invoice_id)
        .options(*INVOICE_DETAILS)
        .execution_options(populate_existing=True)
    )
    if lock:
        query = query.with_for_update(of=Invoice)
    return session.scalar(query)


def owned_invoice(session, business, invoice_id, *, lock=False):
    invoice = load_invoice(session, invoice_id, lock=lock)
    if invoice is None or business.id not in (invoice.retailer_id, invoice.supplier_id):
        raise HTTPException(404, "Invoice not found.")
    return invoice


def supplier_invoice(session, supplier, invoice_id, *, lock=False):
    invoice = load_invoice(session, invoice_id, lock=lock)
    if invoice is None or invoice.supplier_id != supplier.id:
        raise HTTPException(404, "Invoice not found.")
    return invoice


def invoice_view(session, invoice, order=None):
    order = order or session.get(Order, invoice.supplier_order_id)
    balance = account_balance(invoice, order)
    return InvoiceView(
        invoice_id=invoice.id,
        invoice_number=invoice.invoice_number,
        supplier_order_id=invoice.supplier_order_id,
        retailer_id=invoice.retailer_id,
        supplier_id=invoice.supplier_id,
        retailer_name=invoice.retailer_name,
        retailer_address=invoice.retailer_address,
        retailer_area=invoice.retailer_area,
        supplier_name=invoice.supplier_name,
        supplier_address=invoice.supplier_address,
        supplier_tin=invoice.supplier_tin,
        currency=invoice.currency,
        gross_amount=invoice.gross_amount,
        discount_amount=invoice.discount_amount,
        subtotal_amount=invoice.subtotal_amount,
        adjustment_total=invoice.adjustment_total,
        shortage_refund=((order.quantity_review or {}).get("adjustment") or {}).get("refund","0"),
        quantity_correction_total=invoice.net_total + invoice.adjustment_total - invoice.subtotal_amount,
        net_total=invoice.net_total,
        paid_amount=balance["paid_amount"],
        verified_paid=invoice.paid_amount,
        balance_due=balance["balance_due"],
        status=balance["status"],
        due_date=invoice.due_date,
        issued_at=invoice.issued_at,
        updated_at=invoice.updated_at,
        items=[InvoiceItemView.model_validate(item) for item in invoice.items],
        adjustments=[InvoiceAdjustmentView.model_validate(row) for row in invoice.adjustments],
        payments=[PaymentRecordSummary.model_validate(row) for row in invoice.payments],
    )


def recompute_invoice_status(session, invoice):
    session.flush()
    # TEST confirmations never reduce the balance due.
    paid = session.scalar(
        select(func.coalesce(func.sum(PaymentRecord.amount), 0)).where(
            PaymentRecord.invoice_id == invoice.id,
            PaymentRecord.confirmation_status == "verified",
            PaymentRecord.is_test.is_(False),
        )
    )
    paid = money(paid)
    invoice.paid_amount = paid
    net = money(invoice.net_total)
    if paid > net:
        invoice.status = "overpaid"
    elif paid == net:
        invoice.status = "paid"
    elif paid > ZERO:
        invoice.status = "partially_paid"
    else:
        invoice.status = "unpaid"
    # Capture late history on every financial mutation, including gateway reconciliation.
    session.flush()
    from app.services.ledger import reconcile_late
    reconcile_late(session, load_invoice(session, invoice.id))
    return invoice


def receipted_lines(session, order):
    receipts = session.scalars(
        select(DeliveryReceipt)
        .join(OrderItem, DeliveryReceipt.line_id == OrderItem.id)
        .where(OrderItem.order_id == order.id)
        .order_by(DeliveryReceipt.id)
    ).all()
    return receipts


def priced_line(line, receipt):
    if receipt.product_id == line.product_id:
        return line, False
    replacement = line.replacement
    if (
        replacement is not None
        and replacement.status == "approved"
        and receipt.product_id == replacement.product_id
    ):
        return replacement, True
    raise HTTPException(409, "Receipt product does not match order line or approved replacement.")


def line_amounts(pricing, units, pack_size):
    units = Decimal(units)
    pack_size = Decimal(pack_size)
    gross = (pricing.list_price * units / pack_size).quantize(CENT, rounding=ROUND_HALF_UP)
    net = (pricing.unit_price * units / pack_size).quantize(CENT, rounding=ROUND_HALF_UP)
    return gross, net, gross - net


def link_verified_payments(session, invoice, order_id):
    payments = session.scalars(
        select(PaymentRecord)
        .where(
            PaymentRecord.supplier_order_id == order_id,
            PaymentRecord.retailer_id == invoice.retailer_id,
            PaymentRecord.supplier_id == invoice.supplier_id,
            PaymentRecord.invoice_id.is_(None),
            PaymentRecord.confirmation_status == "verified",
            PaymentRecord.is_test.is_(False),
        )
        .with_for_update()
    ).all()
    now = utc_now()
    for payment in payments:
        payment.invoice_id = invoice.id
        payment.reconciled_at = now


def generate_invoice(session, business, order_id):
    from app.models.ledger import Inspection
    from app.services import credit_policy
    from app.services.inspections import billable_receipts

    order = owned_order(session, business, order_id, lock=True)
    existing = session.scalar(
        select(Invoice).where(Invoice.supplier_order_id == order.id).options(*INVOICE_DETAILS)
    )
    if existing is not None:
        invoice = load_invoice(session, existing.id, lock=True)
        link_verified_payments(session, invoice, order.id)
        recompute_invoice_status(session, invoice)
        return load_invoice(session, invoice.id)
    if order.delivery_stage != "delivered_in_inspection":
        raise HTTPException(409, "Order must reach delivered_in_inspection before invoicing.")
    receipts = receipted_lines(session, order)
    inspection = session.get(Inspection, order.id)
    if not inspection or not inspection.confirmed_at or not inspection.witnessed_at:
        from app.services.receipt_state import receipt_state
        state = receipt_state(session, order)
        if state == "ready":
            raise HTTPException(409, "The retailer must confirm delivery in Order details to issue the invoice.")
        if state == "witnessed":
            raise HTTPException(409, "The retailer must confirm the inspected quantities in Credit ledger.")
        raise HTTPException(409, "This delivery needs independent review before invoicing.")
    receipts = billable_receipts(session, inspection, receipts)
    now = credit_policy.now()
    retailer = session.get(Business, order.retailer_id)
    supplier = session.get(Business, order.supplier_id)
    items_by_line = {item.id: item for item in order.items}

    invoice = Invoice(
        invoice_number=f"ORDER-{order.id}",
        supplier_order_id=order.id,
        retailer_id=order.retailer_id,
        supplier_id=order.supplier_id,
        retailer_name=retailer.name,
        retailer_address=retailer.address,
        retailer_area=retailer.area,
        supplier_name=supplier.name,
        supplier_address=supplier.address,
        supplier_tin=supplier.tin,
        currency="BDT",
        gross_amount=ZERO,
        discount_amount=ZERO,
        subtotal_amount=ZERO,
        adjustment_total=ZERO,
        net_total=ZERO,
        paid_amount=ZERO,
        status="unpaid",
        due_date=now.astimezone(credit_policy.DHAKA).date() + timedelta(days=order.credit_days),
        issued_at=now,
    )
    gross_total = ZERO
    discount_total = ZERO
    subtotal = ZERO
    for receipt, accepted_units in receipts:
        line = items_by_line.get(receipt.line_id)
        if line is None:
            raise HTTPException(409, "Delivery receipt does not belong to this order.")
        pricing, is_replacement = priced_line(line, receipt)
        gross, net, discount = line_amounts(pricing, accepted_units, receipt.pack_size)
        invoice.items.append(
            InvoiceItem(
                order_item_id=line.id,
                receipt_id=receipt.id,
                product_id=receipt.product_id,
                is_replacement=is_replacement,
                product_name=pricing.product_name,
                pack_label=pricing.pack_label,
                pack_size=receipt.pack_size,
                received_units=accepted_units,
                list_pack_price=pricing.list_price,
                unit_pack_price=pricing.unit_price,
                offer_code=pricing.offer_code,
                offer_label=pricing.offer_label,
                offer_percent=pricing.offer_percent,
                gross_amount=gross,
                discount_amount=discount,
                line_total=net,
            )
        )
        gross_total += gross
        discount_total += discount
        subtotal += net
    invoice.gross_amount = money(gross_total)
    invoice.discount_amount = money(discount_total)
    invoice.subtotal_amount = money(subtotal)
    invoice.net_total = money(subtotal)
    session.add(invoice)
    session.flush()
    invoice.invoice_number = f"INV-{now.strftime('%Y%m%d')}-{invoice.id:06d}"
    link_verified_payments(session, invoice, order.id)
    recompute_invoice_status(session, invoice)
    session.flush()
    return load_invoice(session, invoice.id)


def list_invoices(session, business, status, page, page_size):
    owner = Invoice.retailer_id if business.role == "retailer" else Invoice.supplier_id
    query = (select(Invoice, Order).join(Order, Order.id == Invoice.supplier_order_id)
             .where(owner == business.id).options(*INVOICE_DETAILS).order_by(Invoice.id.desc()))
    offset = (page - 1) * page_size
    if status is None:
        total = session.scalar(select(func.count(Invoice.id)).where(owner == business.id))
        query = query.offset(offset).limit(page_size)
    else:
        # Stored status excludes confirmed cash and prototype payments.
        total = 0
    items = []
    for invoice, order in session.execute(query):
        if status is not None:
            if account_balance(invoice, order)["status"] != status:
                continue
            total += 1
            if not offset < total <= offset + page_size:
                continue
        items.append(invoice_view(session, invoice, order))
    return InvoicePage(
        items=items,
        page=page,
        page_size=page_size,
        total=total,
    )


def apply_adjustment(session, supplier, invoice_id, return_case_id, refund_method=None):
    invoice = supplier_invoice(session, supplier, invoice_id, lock=True)
    case = session.scalar(
        select(ReturnCase).where(ReturnCase.id == return_case_id).with_for_update()
    )
    if case is None:
        raise HTTPException(404, "Return case not found.")
    if case.status != "completed":
        raise HTTPException(409, "Return case must be completed before invoice adjustment.")
    if case.remedy not in ("refund", "credit_note"):
        raise HTTPException(422, "Replacement returns do not create invoice adjustments.")
    receipt = session.get(DeliveryReceipt, case.receipt_id)
    line = session.get(OrderItem, receipt.line_id) if receipt is not None else None
    if line is None or line.order_id != invoice.supplier_order_id:
        raise HTTPException(409, "Return case does not belong to this invoice's order.")
    existing = session.scalar(
        select(InvoiceAdjustment.id).where(InvoiceAdjustment.return_case_id == case.id)
    )
    if existing is not None:
        raise HTTPException(409, "Return case has already been adjusted on an invoice.")
    item = session.scalar(
        select(InvoiceItem).where(
            InvoiceItem.invoice_id == invoice.id,
            InvoiceItem.receipt_id == case.receipt_id,
        )
    )
    if item is None:
        raise HTTPException(409, "Return receipt is not part of this invoice.")

    prior = session.execute(
        select(ReturnCase.quantity, InvoiceAdjustment.amount)
        .join(InvoiceAdjustment, InvoiceAdjustment.return_case_id == ReturnCase.id)
        .where(
            ReturnCase.receipt_id == case.receipt_id,
            InvoiceAdjustment.invoice_id == invoice.id,
        )
    ).all()
    prior_units = sum(row.quantity for row in prior)
    prior_amount = sum((money(row.amount) for row in prior), ZERO)
    # The inspection can accept fewer units than an earlier physical inventory receipt.
    from app.models.ledger import InspectionLine
    from app.models.core import StockAllocation
    from app.services.ledger_reviews import current_units
    line_snapshot = session.scalar(select(InspectionLine).join(StockAllocation).where(
        StockAllocation.item_id == item.order_item_id, StockAllocation.product_id == item.product_id))
    payable_units = current_units(session, invoice, line_snapshot) if line_snapshot else item.received_units
    eligible_units = min(item.received_units, payable_units)
    remaining = money(item.unit_pack_price * eligible_units / item.pack_size) - prior_amount
    if prior_units + case.quantity > eligible_units:
        raise HTTPException(409, "Return exceeds the remaining billed units on this line.")
    if prior_units + case.quantity == eligible_units:
        amount = remaining
    else:
        amount = (
            item.unit_pack_price * Decimal(case.quantity) / Decimal(item.pack_size)
        ).quantize(CENT, rounding=ROUND_HALF_UP)
        amount = min(amount, remaining)
    if amount <= ZERO:
        raise HTTPException(409, "No remaining invoice value is available for this return.")
    refunded = ZERO
    if refund_method:
        from app.services.standing import projected
        from app.models.core import Order
        state = projected(session,invoice)
        order = session.get(Order,invoice.supplier_order_id)
        if order.payment_method in ("cod","advance_cod") and not order.cash.get("matched"):
            raise HTTPException(409, "Confirm cash collection before refunding.")
        refunded = max(ZERO,amount - state["outstanding"])
    session.add(
        InvoiceAdjustment(
            refund_amount=refunded, refund_method=refund_method,
            invoice_id=invoice.id,
            supplier_order_id=invoice.supplier_order_id,
            return_case_id=case.id,
            adjustment_type=case.remedy,
            return_settlement_reference=case.reference,
            amount=amount,
            currency="BDT",
            applied_by_id=supplier.id,
        )
    )
    invoice.adjustment_total = money(invoice.adjustment_total) + amount
    invoice.net_total = max(ZERO, money(invoice.net_total) - amount)
    recompute_invoice_status(session, invoice)
    session.commit()
    return invoice_view(session, load_invoice(session, invoice.id))


def unmatched_payments(session, business):
    owner = PaymentRecord.retailer_id if business.role == "retailer" else PaymentRecord.supplier_id
    payments = session.scalars(
        select(PaymentRecord)
        .where(
            owner == business.id,
            PaymentRecord.invoice_id.is_(None),
            PaymentRecord.confirmation_status == "verified",
            PaymentRecord.is_test.is_(False),
        )
        .order_by(PaymentRecord.id.desc())
    )
    return [PaymentRecordSummary.model_validate(payment) for payment in payments]


def reconcile(session, supplier, invoice_id, payment_ids):
    invoice = supplier_invoice(session, supplier, invoice_id, lock=True)
    if payment_ids:
        payments = list(
            session.scalars(
                select(PaymentRecord)
                .where(PaymentRecord.id.in_(set(payment_ids)))
                .with_for_update()
            )
        )
        if len({payment.id for payment in payments}) != len(set(payment_ids)):
            raise HTTPException(404, "Payment record not found.")
        if len(payments) != len(set(payment_ids)):
            raise HTTPException(409, "A payment record may only be reconciled once.")
    else:
        payments = list(
            session.scalars(
                select(PaymentRecord)
                .where(
                    PaymentRecord.supplier_order_id == invoice.supplier_order_id,
                    PaymentRecord.invoice_id.is_(None),
                    PaymentRecord.retailer_id == invoice.retailer_id,
                    PaymentRecord.supplier_id == invoice.supplier_id,
                    PaymentRecord.confirmation_status == "verified",
                    PaymentRecord.is_test.is_(False),
                )
                .with_for_update()
            )
        )
    now = utc_now()
    for payment in payments:
        if payment.is_test or payment.confirmation_status != "verified":
            raise HTTPException(409, "Only verified live payments can be reconciled.")
        if payment.retailer_id != invoice.retailer_id or payment.supplier_id != invoice.supplier_id:
            raise HTTPException(409, "Payment does not belong to this invoice's retailer and supplier.")
        if payment.invoice_id is not None and payment.invoice_id != invoice.id:
            raise HTTPException(409, "Payment is already reconciled to another invoice.")
        if payment.supplier_order_id is not None and payment.supplier_order_id != invoice.supplier_order_id:
            raise HTTPException(409, "Payment belongs to a different supplier order.")
        if payment.invoice_id == invoice.id:
            continue
        payment.invoice_id = invoice.id
        payment.supplier_order_id = invoice.supplier_order_id
        payment.reconciled_at = now
    recompute_invoice_status(session, invoice)
    session.commit()
    return invoice_view(session, load_invoice(session, invoice.id))


def verified_payments(session, invoice):
    return list(
        session.scalars(
            select(PaymentRecord)
            .where(
                PaymentRecord.invoice_id == invoice.id,
                PaymentRecord.confirmation_status == "verified",
                PaymentRecord.is_test.is_(False),
            )
            .order_by(PaymentRecord.id)
        )
    )


def receipt_view(invoice, payment, payments):
    cumulative = sum((money(row.amount) for row in payments), ZERO)
    index = next((position for position, row in enumerate(payments, 1) if row.id == payment.id), 0)
    return InstalmentReceiptView(
        receipt_number=payment.receipt_number,
        receipt_issued_at=payment.receipt_issued_at,
        payment_id=payment.id,
        invoice_id=invoice.id,
        invoice_number=invoice.invoice_number,
        supplier_order_id=invoice.supplier_order_id,
        payment_reference=payment.payment_reference,
        provider=payment.provider,
        payment_phase=payment.payment_phase,
        amount=payment.amount,
        currency=payment.currency,
        confirmed_at=payment.confirmed_at,
        cumulative_paid=cumulative,
        invoice_net_total=invoice.net_total,
        remaining_balance=max(ZERO, money(invoice.net_total) - cumulative),
        instalment_index=index,
        total_verified_instalments=len(payments),
    )


def issue_receipt(session, business, invoice_id, payment_id):
    invoice = owned_invoice(session, business, invoice_id, lock=True)
    payment = session.scalar(
        select(PaymentRecord)
        .where(PaymentRecord.id == payment_id, PaymentRecord.invoice_id == invoice.id)
        .with_for_update()
    )
    if payment is None:
        raise HTTPException(404, "Payment record not found on this invoice.")
    if payment.is_test or payment.confirmation_status != "verified":
        raise HTTPException(409, "Only verified live payments can receive an official instalment receipt.")
    now = utc_now()
    if payment.receipt_number is None:
        payment.receipt_number = f"RCP-{now.strftime('%Y%m%d')}-{payment.id:06d}"
        payment.receipt_issued_at = now
    payments = verified_payments(session, invoice)
    if not any(row.id == payment.id for row in payments):
        raise HTTPException(409, "Only verified live payments can receive an official instalment receipt.")
    view = receipt_view(invoice, payment, payments)
    session.commit()
    return view


def receipt_document(session, business, invoice_id, payment_id):
    invoice = owned_invoice(session, business, invoice_id)
    payment = session.scalar(
        select(PaymentRecord).where(
            PaymentRecord.id == payment_id, PaymentRecord.invoice_id == invoice.id
        )
    )
    if payment is None:
        raise HTTPException(404, "Payment record not found on this invoice.")
    if payment.is_test or payment.confirmation_status != "verified":
        raise HTTPException(409, "Only verified live payments can receive an official instalment receipt.")
    if payment.receipt_number is None:
        raise HTTPException(409, "Issue the instalment receipt before downloading it.")
    return invoice, payment, receipt_view(invoice, payment, verified_payments(session, invoice))

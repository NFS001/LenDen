from typing import Annotated

from fastapi import APIRouter, Depends, Response

from app.core.auth import Database, Retailer, Supplier, current_business
from app.models.core import Business
from app.services import invoicing as service
from app.services.catalogue import PageNumber, PageSize, PathID
from app.services.pdf import render_invoice_pdf, render_receipt_pdf
from app.views.invoicing import (
    InstalmentReceiptView,
    InvoiceAdjustmentCreate,
    InvoiceGenerateRequest,
    InvoicePage,
    InvoiceStatus,
    InvoiceView,
    PaymentRecordSummary,
    ReconcilePaymentsRequest,
)

router = APIRouter(tags=["Invoices and payments"])
Owner = Annotated[Business, Depends(current_business)]


def pdf_response(content: bytes, filename: str) -> Response:
    return Response(
        content=content,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.post("/supplier/orders/{order_id}/invoice", response_model=InvoiceView, status_code=201)
def supplier_invoice(order_id: PathID, data: InvoiceGenerateRequest, session: Database, supplier: Supplier):
    invoice = service.generate_invoice(session, supplier, order_id)
    session.commit()
    return service.invoice_view(session, invoice)


@router.post("/retailer/orders/{order_id}/invoice", response_model=InvoiceView, status_code=201)
def retailer_invoice(order_id: PathID, data: InvoiceGenerateRequest, session: Database, retailer: Retailer):
    invoice = service.generate_invoice(session, retailer, order_id)
    session.commit()
    return service.invoice_view(session, invoice)


@router.get("/supplier/invoices", response_model=InvoicePage)
def supplier_invoices(
    session: Database,
    supplier: Supplier,
    status: InvoiceStatus | None = None,
    page: PageNumber = 1,
    page_size: PageSize = 20,
):
    return service.list_invoices(session, supplier, status, page, page_size)


@router.get("/retailer/invoices", response_model=InvoicePage)
def retailer_invoices(
    session: Database,
    retailer: Retailer,
    status: InvoiceStatus | None = None,
    page: PageNumber = 1,
    page_size: PageSize = 20,
):
    return service.list_invoices(session, retailer, status, page, page_size)


@router.get("/invoices/{invoice_id}", response_model=InvoiceView)
def read_invoice(invoice_id: PathID, session: Database, owner: Owner):
    return service.invoice_view(session, service.owned_invoice(session, owner, invoice_id))


@router.get("/invoices/{invoice_id}/pdf")
def invoice_pdf(invoice_id: PathID, session: Database, owner: Owner):
    invoice = service.owned_invoice(session, owner, invoice_id)
    content = render_invoice_pdf(
        invoice,
        invoice.items,
        invoice.adjustments,
        service.verified_payments(session, invoice),
    )
    return pdf_response(content, f"{invoice.invoice_number}.pdf")


@router.post(
    "/supplier/invoices/{invoice_id}/adjustments", response_model=InvoiceView, status_code=201
)
def create_adjustment(
    invoice_id: PathID,
    data: InvoiceAdjustmentCreate,
    session: Database,
    supplier: Supplier,
):
    return service.apply_adjustment(session, supplier, invoice_id, data.return_case_id)


@router.get("/supplier/payments/unmatched", response_model=list[PaymentRecordSummary])
def supplier_unmatched(session: Database, supplier: Supplier):
    return service.unmatched_payments(session, supplier)


@router.get("/retailer/payments/unmatched", response_model=list[PaymentRecordSummary])
def retailer_unmatched(session: Database, retailer: Retailer):
    return service.unmatched_payments(session, retailer)


@router.post("/supplier/invoices/{invoice_id}/reconcile", response_model=InvoiceView)
def reconcile_invoice(
    invoice_id: PathID,
    data: ReconcilePaymentsRequest,
    session: Database,
    supplier: Supplier,
):
    return service.reconcile(session, supplier, invoice_id, data.payment_record_ids)


@router.post(
    "/invoices/{invoice_id}/payments/{payment_id}/receipt",
    response_model=InstalmentReceiptView,
    status_code=201,
)
def issue_receipt(invoice_id: PathID, payment_id: PathID, session: Database, owner: Owner):
    return service.issue_receipt(session, owner, invoice_id, payment_id)


@router.get("/invoices/{invoice_id}/payments/{payment_id}/receipt/pdf")
def receipt_pdf(invoice_id: PathID, payment_id: PathID, session: Database, owner: Owner):
    invoice, payment, receipt = service.receipt_document(session, owner, invoice_id, payment_id)
    content = render_receipt_pdf(
        invoice,
        payment,
        receipt.cumulative_paid,
        receipt.instalment_index,
        receipt.total_verified_instalments,
    )
    return pdf_response(content, f"{payment.receipt_number}.pdf")


@router.get("/supplier/payments/online")
def online_payments(session: Database, supplier: Supplier):
    from sqlalchemy import select
    from app.models.core import Order
    from app.models.invoicing import PaymentRecord

    rows = session.execute(
        select(PaymentRecord, Order.status, Business.name)
        .join(Order, Order.id == PaymentRecord.supplier_order_id)
        .join(Business, Business.id == Order.retailer_id)
        .where(PaymentRecord.supplier_id == supplier.id, Order.supplier_id == supplier.id,
               PaymentRecord.channel.is_distinct_from("Cash"),
               PaymentRecord.confirmation_status.in_(("test_confirmed", "verified")))
        .order_by(PaymentRecord.id.desc())
    )
    return [dict(id=p.id, order_id=p.supplier_order_id, shop=shop, amount=p.amount,
                 channel=p.channel, at=p.confirmed_at, phase=p.payment_phase,
                 state="Released" if p.reconciled_at else "Refund pending" if status in ("cancelled", "rejected") else "Held")
            for p, status, shop in rows]

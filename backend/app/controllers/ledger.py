from collections import defaultdict
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert

from app.controllers.verification import Admin
from app.core.auth import Database, Retailer, current_business, password_hasher
from app.core.environment import registration_mode
from app.models.core import Business, Order
from app.models.invoicing import Invoice
from app.models.ledger import DeliveryReport, Inspection, LedgerCorrection
from app.services import inspections, ledger
from app.services import ledger_reviews as reviews
from app.services.catalogue import PageNumber, PageSize, PathID
from app.services.invoicing import ZERO, owned_invoice
from app.views.common import Reputation
from app.views.invoicing import PaymentRecordSummary
from app.views.ledger import (
    AgentAccount,
    AgentView,
    Assignment,
    CorrectionInput,
    CorrectionView,
    CreditEntry,
    Decision,
    InspectionView,
    LedgerPage,
    ManualPayment,
    Receipt,
    ReportInput,
    ReportView,
    Witness,
)

router = APIRouter(tags=["Inspection and credit ledger"])
Verified = Annotated[Business, Depends(current_business)]


def trader(actor: Verified):
    if actor.role not in {"retailer", "supplier"}:
        raise HTTPException(403, "Retailer or supplier account required.")
    return actor


Trader = Annotated[Business, Depends(trader)]


@router.post("/admin/inspection-agents", response_model=AgentView, status_code=201)
def provision_agent(data: AgentAccount, session: Database, admin: Admin):
    email = str(data.email).lower()
    agent = session.scalar(
        insert(Business)
        .values(
            name=data.name,
            email=email,
            role="agent", registration_mode=registration_mode(),
            verified=True,
            verification_status="approved",
            password_hash=password_hasher.hash(data.password.get_secret_value()),
        )
        .on_conflict_do_nothing(index_elements=["email"])
        .returning(Business)
    )
    if agent is None:
        raise HTTPException(409, "Account address already assigned.")
    session.commit()
    return agent


@router.get("/admin/inspection-agents", response_model=list[AgentView])
def list_agents(session: Database, admin: Admin):
    return session.scalars(
        select(Business).filter_by(role="agent", registration_mode=registration_mode(), verified=True).order_by(Business.id)
    ).all()


@router.get("/agent/inspections", response_model=list[int])
def assigned_orders(session: Database, actor: Verified, page: PageNumber = 1, page_size: PageSize = 20):
    if actor.role != "agent":
        raise HTTPException(403, "Delivery agent account required.")
    return session.scalars(
        select(Inspection.order_id)
        .filter_by(agent_id=actor.id)
        .order_by(Inspection.order_id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()


@router.put("/admin/orders/{order_id}/inspection-agent", response_model=InspectionView)
def assign(order_id: PathID, data: Assignment, session: Database, admin: Admin):
    inspection = inspections.assign(session, order_id, admin, data.agent_id)
    session.commit()
    return inspections.inspection_view(session, session.get(Order, order_id), inspection)


@router.get("/orders/{order_id}/inspection", response_model=InspectionView)
def inspection(order_id: PathID, session: Database, actor: Verified):
    order = inspections.order_for(session, order_id, actor)
    return inspections.inspection_view(session, order, inspections.inspection_for(session, order))


@router.put("/agent/orders/{order_id}/inspection", response_model=InspectionView)
def witness(order_id: PathID, data: Witness, session: Database, actor: Verified):
    if actor.role != "agent":
        raise HTTPException(403, "An independently authenticated delivery agent is required.")
    order = inspections.order_for(session, order_id, actor, lock=True)
    inspection = inspections.inspection_for(session, order)
    inspections.witness(session, order, inspection, data)
    session.commit()
    return inspections.inspection_view(session, order, inspection)


@router.put("/retailer/orders/{order_id}/inspection", response_model=InspectionView)
def confirm(order_id: PathID, data: Receipt, session: Database, retailer: Retailer):
    order = inspections.order_for(session, order_id, retailer, lock=True)
    inspection = inspections.inspection_for(session, order)
    invoice = inspections.finalize(session, order, inspection, retailer, data)
    from app.controllers.demo_payments import release
    release(session, order, invoice)
    reviews.evaluate_denial(session, order, inspection)
    session.commit()
    return inspections.inspection_view(session, order, inspection)


@router.get("/ledger", response_model=LedgerPage)
def ledger_page(
    session: Database,
    actor: Trader,
    overdue: bool | None = None,
    partner_id: Annotated[int | None, Query(gt=0)] = None,
    page: PageNumber = 1,
    page_size: PageSize = 20,
):
    owner, partner = (
        (Invoice.retailer_id, Invoice.supplier_id)
        if actor.role == "retailer"
        else (Invoice.supplier_id, Invoice.retailer_id)
    )
    query = select(Invoice).where(owner == actor.id)
    if partner_id:
        query = query.where(partner == partner_id)
    items = []
    total = 0
    balances = defaultdict(lambda: ZERO)
    for invoice in session.scalars(query.order_by(Invoice.id.desc())):
        from app.services.standing import projected
        facts = projected(session, invoice)
        if overdue is not None and bool(facts["overdue_amount"]) != overdue:
            continue
        balances[getattr(invoice, partner.key)] += facts["outstanding"]
        if (page - 1) * page_size <= total < page * page_size:
            items.append(facts)
        total += 1
    return {
        "items": items,
        "total": total,
        "total_outstanding": sum(balances.values(), ZERO),
        "outstanding_by_partner": balances,
    }


@router.get("/ledger/{invoice_id}", response_model=CreditEntry)
def ledger_detail(invoice_id: PathID, session: Database, actor: Trader):
    from app.services.standing import projected
    return projected(session, owned_invoice(session, actor, invoice_id))


@router.post(
    "/admin/invoices/{invoice_id}/verified-payments",
    response_model=PaymentRecordSummary,
    status_code=201,
)
def payment(invoice_id: PathID, data: ManualPayment, session: Database, admin: Admin):
    row = ledger.record_payment(session, invoice_id, admin, data)
    session.commit()
    return row


@router.get("/reputation/me", response_model=Reputation)
def own_reputation(session: Database, actor: Trader):
    return ledger.reputation(session, actor)


@router.get("/catalogue/suppliers/{supplier_id}/reputation", response_model=Reputation)
def supplier_profile(supplier_id: PathID, session: Database, retailer: Retailer):
    supplier = session.get(Business, supplier_id)
    if not supplier or not supplier.verified or supplier.role != "supplier":
        raise HTTPException(404, "Supplier not found.")
    return ledger.reputation(session, supplier)


def report_view(session, order, report):
    return {
        "complaint_id": report.complaint_id,
        "reporter_id": report.reporter_id,
        "accused_id": report.accused_id,
        "category": report.category,
        "evidence": report.evidence,
        "complaint": report.case,
        "inspection": inspections.inspection_view(
            session, order, inspections.inspection_for(session, order)
        ),
    }


@router.post("/orders/{order_id}/inspection-reports", response_model=ReportView, status_code=201)
def file_report(order_id: PathID, data: ReportInput, session: Database, actor: Trader):
    order = inspections.order_for(session, order_id, actor, lock=True)
    row = reviews.file_report(session, order, actor, data)
    session.commit()
    return report_view(session, order, row)


def report_for(session, order_id, report_id):
    row = session.get(DeliveryReport, report_id)
    if not row or row.order_id != order_id:
        raise HTTPException(404, "Report not found.")
    return row


@router.get("/orders/{order_id}/inspection-reports", response_model=list[ReportView])
def reports(order_id: PathID, session: Database, actor: Verified):
    order = inspections.order_for(session, order_id, actor)
    return [
        report_view(session, order, row)
        for row in session.scalars(select(DeliveryReport).filter_by(order_id=order.id))
    ]


@router.put("/admin/orders/{order_id}/inspection-reports/{report_id}", response_model=ReportView)
def resolve_report(order_id: PathID, report_id: PathID, data: Decision, session: Database, admin: Admin):
    order = inspections.order_for(session, order_id, admin, lock=True)
    row = report_for(session, order.id, report_id)
    reviews.resolve_report(session, order, row, admin, data)
    session.commit()
    return report_view(session, order, row)


@router.post("/orders/{order_id}/ledger-corrections", response_model=CorrectionView, status_code=201)
def request_correction(order_id: PathID, data: CorrectionInput, session: Database, actor: Trader):
    order = inspections.order_for(session, order_id, actor, lock=True)
    row = reviews.request_correction(session, order, actor, data)
    session.commit()
    return row


@router.get("/orders/{order_id}/ledger-corrections", response_model=list[CorrectionView])
def corrections(order_id: PathID, session: Database, actor: Verified):
    if actor.role == "agent":
        raise HTTPException(403, "Financial review requires a transaction party or administrator.")
    order = inspections.order_for(session, order_id, actor)
    return session.scalars(
        select(LedgerCorrection).filter_by(order_id=order.id).order_by(LedgerCorrection.id)
    ).all()


@router.put("/admin/orders/{order_id}/ledger-corrections/{correction_id}", response_model=CorrectionView)
def resolve_correction(
    order_id: PathID, correction_id: PathID, data: Decision, session: Database, admin: Admin
):
    order = inspections.order_for(session, order_id, admin, lock=True)
    row = session.get(LedgerCorrection, correction_id)
    if not row or row.order_id != order.id:
        raise HTTPException(404, "Correction not found.")
    reviews.resolve_correction(session, order, row, admin, data)
    session.commit()
    return row

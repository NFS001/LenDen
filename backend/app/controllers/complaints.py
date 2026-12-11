from fastapi import APIRouter, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.controllers.verification import Admin
from app.core import db
from app.core.auth import Retailer, Supplier
from app.models.complaints import Complaint, ComplaintDecision, SupplierReply
from app.services.complaints import find_order
from app.views.complaints import (
    ComplaintView,
    DecisionRequest,
    OpenComplaint,
    ReplyRequest,
    ReplyView,
    RetailerDecision,
)

retailer_complaints_router = APIRouter(tags=["Retailer complaints"])
supplier_complaints_router = APIRouter(prefix="/supplier/complaints", tags=["Supplier complaints"])
decision_router = APIRouter(tags=["Complaint decisions"])


@retailer_complaints_router.post("/orders/{order_id}/complaints", status_code=201)
def open_complaint(order_id: str, report: OpenComplaint, actor: Retailer) -> ComplaintView:
    store_id = str(actor.id)
    order = find_order(order_id)
    if order is None or order.store_id != store_id:
        raise HTTPException(status_code=404, detail="Order not found")
    if report.order_line_id is not None and report.order_line_id not in order.line_ids:
        raise HTTPException(status_code=422, detail="Selected line does not belong to this order")

    with Session(db.get_engine()) as session, session.begin():
        complaint = Complaint(
            order_id=order_id,
            order_line_id=report.order_line_id,
            store_id=store_id,
            supplier_id=order.supplier_id,
            description=report.description,
        )
        session.add(complaint)
        session.flush()
        return ComplaintView.model_validate(complaint)


@retailer_complaints_router.get("/complaints")
def list_retailer_complaints(actor: Retailer) -> list[ComplaintView]:
    store_id = str(actor.id)
    with Session(db.get_engine()) as session:
        rows = session.scalars(
            select(Complaint).where(Complaint.store_id == store_id).order_by(Complaint.complaint_id.desc())
        ).all()
        return [ComplaintView.model_validate(row) for row in rows]


@retailer_complaints_router.get("/complaints/{complaint_id}")
def read_complaint(complaint_id: int, actor: Retailer) -> ComplaintView:
    store_id = str(actor.id)
    with Session(db.get_engine()) as session:
        complaint = session.scalar(
            select(Complaint).where(Complaint.complaint_id == complaint_id, Complaint.store_id == store_id)
        )
        if complaint is None:
            raise HTTPException(status_code=404, detail="Complaint not found")
        return ComplaintView.model_validate(complaint)


def _assigned_complaint(session: Session, complaint_id: int, supplier_id: str) -> Complaint:
    complaint = session.scalar(
        select(Complaint).where(Complaint.complaint_id == complaint_id, Complaint.supplier_id == supplier_id)
    )
    if complaint is None:
        raise HTTPException(status_code=404, detail="Complaint not found")
    return complaint


@supplier_complaints_router.get("")
def list_supplier_complaints(actor: Supplier) -> list[ComplaintView]:
    supplier_id = str(actor.id)
    with Session(db.get_engine()) as session:
        rows = session.scalars(
            select(Complaint).where(Complaint.supplier_id == supplier_id).order_by(Complaint.complaint_id.desc())
        ).all()
        return [ComplaintView.model_validate(row) for row in rows]


@supplier_complaints_router.get("/{complaint_id}")
def read_assigned(complaint_id: int, actor: Supplier) -> ComplaintView:
    supplier_id = str(actor.id)
    with Session(db.get_engine()) as session:
        return ComplaintView.model_validate(_assigned_complaint(session, complaint_id, supplier_id))


@supplier_complaints_router.post("/{complaint_id}/replies", status_code=201)
def reply(complaint_id: int, body: ReplyRequest, actor: Supplier) -> ReplyView:
    supplier_id = str(actor.id)
    with Session(db.get_engine()) as session, session.begin():
        complaint = session.scalar(select(Complaint).filter_by(complaint_id=complaint_id, supplier_id=supplier_id)
                                   .with_for_update())
        if complaint is None:
            raise HTTPException(404, "Complaint not found")
        if complaint.status == "resolved":
            raise HTTPException(409, "This complaint is resolved. Open a new complaint for a further issue.")
        response = SupplierReply(complaint_id=complaint.complaint_id, supplier_id=supplier_id, message=body.message)
        session.add(response)
        session.flush()
        return ReplyView.model_validate(response)


def _record_decision(query, expected: str, status: str, role: str, actor: str, reason: str) -> ComplaintView:
    with Session(db.get_engine()) as session, session.begin():
        complaint = session.scalar(query.with_for_update())
        if complaint is None:
            raise HTTPException(404, "Complaint not found")
        if complaint.status != expected:
            raise HTTPException(409, f"Complaint must be {expected} for this action")
        complaint.status = status
        session.add(
            ComplaintDecision(
                complaint_id=complaint.complaint_id,
                status=status,
                actor_role=role,
                actor_id=actor,
                reason=reason,
            )
        )
        session.flush()
        return ComplaintView.model_validate(complaint)


@decision_router.post("/complaints/{complaint_id}/decisions")
def retailer_decision(complaint_id: int, decision: RetailerDecision, actor: Retailer) -> ComplaintView:
    store_id = str(actor.id)
    query = select(Complaint).where(Complaint.complaint_id == complaint_id, Complaint.store_id == store_id)
    return _record_decision(query, "open", decision.status, "retailer", store_id, decision.reason)


@decision_router.get("/admin/complaints")
def list_admin_complaints(actor: Admin) -> list[ComplaintView]:
    with Session(db.get_engine()) as session:
        rows = session.scalars(
            select(Complaint)
            .where(Complaint.decisions.any(ComplaintDecision.status == "escalated"))
            .order_by(Complaint.complaint_id.desc())
        ).all()
        return [ComplaintView.model_validate(row) for row in rows]


@decision_router.get("/admin/complaints/{complaint_id}")
def admin_review(complaint_id: int, actor: Admin) -> ComplaintView:
    with Session(db.get_engine()) as session:
        complaint = session.scalar(
            select(Complaint).where(
                Complaint.complaint_id == complaint_id,
                Complaint.decisions.any(ComplaintDecision.status == "escalated"),
            )
        )
        if complaint is None:
            raise HTTPException(404, "Escalated complaint not found")
        return ComplaintView.model_validate(complaint)


@decision_router.post("/admin/complaints/{complaint_id}/resolution")
def admin_resolution(complaint_id: int, decision: DecisionRequest, actor: Admin) -> ComplaintView:
    admin_id = str(actor.id)
    query = select(Complaint).where(Complaint.complaint_id == complaint_id)
    return _record_decision(query, "escalated", "resolved", "administrator", admin_id, decision.reason)

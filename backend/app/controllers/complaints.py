from fastapi import APIRouter, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.controllers.verification import Admin
from app.core.auth import Database, Retailer, Supplier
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
def open_complaint(order_id: str, report: OpenComplaint, session: Database, actor: Retailer) -> ComplaintView:
    store_id = str(actor.id)
    order = find_order(session, order_id)
    if order is None or order.store_id != store_id:
        raise HTTPException(status_code=404, detail="Order not found")
    if report.order_line_id is not None and report.order_line_id not in order.line_ids:
        raise HTTPException(status_code=422, detail="Selected line does not belong to this order")

    from app.models.core import Order
    order_id = str(int(order_id))
    session.execute(select(Order.id).where(Order.id == int(order_id)).with_for_update())
    active = session.scalar(select(Complaint).where(Complaint.order_id == order_id,
        Complaint.status.in_(["open", "escalated"])))
    if active:
        raise HTTPException(409, "An issue is already awaiting review. Open Complaints.")
    complaint = Complaint(
        order_id=order_id,
        order_line_id=report.order_line_id,
        store_id=store_id,
        supplier_id=order.supplier_id,
        description=report.description,
    )
    session.add(complaint)
    session.flush()
    if report.photo is not None:
        from app.controllers.quantity_reviews import attach_retailer_photo
        attach_retailer_photo(session.get(Order, int(order_id)), complaint.complaint_id, report.photo)
    if report.shortage and report.shortages:
        raise HTTPException(422,"Send a single list of missing products.")
    if report.shortage or report.shortages:
        from app.controllers.quantity_reviews import record_shortage
        record_shortage(session,session.get(Order,int(order_id)),complaint,report.shortages or [report.shortage])
    view = ComplaintView.model_validate(complaint)
    session.commit()
    return view


@retailer_complaints_router.get("/complaints")
def list_retailer_complaints(session: Database, actor: Retailer) -> list[ComplaintView]:
    store_id = str(actor.id)
    rows = session.scalars(
        select(Complaint).where(Complaint.store_id == store_id).order_by(Complaint.complaint_id.desc())
    ).all()
    return [ComplaintView.model_validate(row) for row in rows]


@retailer_complaints_router.get("/complaints/{complaint_id}")
def read_complaint(complaint_id: int, session: Database, actor: Retailer) -> ComplaintView:
    store_id = str(actor.id)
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
def list_supplier_complaints(session: Database, actor: Supplier) -> list[ComplaintView]:
    supplier_id = str(actor.id)
    rows = session.scalars(
        select(Complaint).where(Complaint.supplier_id == supplier_id).order_by(Complaint.complaint_id.desc())
    ).all()
    return [ComplaintView.model_validate(row) for row in rows]


@supplier_complaints_router.get("/{complaint_id}")
def read_assigned(complaint_id: int, session: Database, actor: Supplier) -> ComplaintView:
    supplier_id = str(actor.id)
    return ComplaintView.model_validate(_assigned_complaint(session, complaint_id, supplier_id))


@supplier_complaints_router.post("/{complaint_id}/replies", status_code=201)
def reply(complaint_id: int, body: ReplyRequest, session: Database, actor: Supplier) -> ReplyView:
    supplier_id = str(actor.id)
    complaint = session.scalar(
        select(Complaint).filter_by(complaint_id=complaint_id, supplier_id=supplier_id).with_for_update()
    )
    if complaint is None:
        raise HTTPException(404, "Complaint not found")
    if complaint.status == "resolved":
        raise HTTPException(409, "This complaint is resolved. Open a new complaint for a further issue.")
    response = SupplierReply(complaint_id=complaint.complaint_id, supplier_id=supplier_id, message=body.message)
    session.add(response)
    session.flush()
    view = ReplyView.model_validate(response)
    session.commit()
    return view


def _record_decision(session: Session, query, expected: str, status: str, role: str, actor: str, reason: str) -> ComplaintView:
    complaint = session.scalar(query.with_for_update())
    if complaint is None:
        raise HTTPException(404, "Complaint not found")
    if complaint.status != expected:
        raise HTTPException(409, f"Complaint must be {expected} for this action")
    from app.models.core import Order
    order = session.get(Order, int(complaint.order_id), with_for_update=True)
    review = order.quantity_review or {}
    if review.get("case")==complaint.complaint_id and review["state"]=="approved":
        raise HTTPException(409, "Confirm the adjusted delivery before closing this case.")
    if review.get("case")==complaint.complaint_id and review["state"]=="escalated":
        raise HTTPException(409,"Use the delivery quantity decision.")
    if review.get("case")==complaint.complaint_id and status=="escalated":
        from app.controllers.quantity_reviews import evidence
        proof = evidence(session,order,review)
        if proof.get("proof") is None:
            raise HTTPException(409,"Wait for the driver to finish the handoff.")
        order.quantity_review = dict(proof,state="escalated",evidence=reason)
    if review.get("case")==complaint.complaint_id and status=="resolved":
        order.quantity_review = dict(review,state="dismissed",decision=reason)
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
    view = ComplaintView.model_validate(complaint)
    session.commit()
    return view


@decision_router.post("/complaints/{complaint_id}/decisions")
def retailer_decision(complaint_id: int, decision: RetailerDecision, session: Database, actor: Retailer) -> ComplaintView:
    store_id = str(actor.id)
    query = select(Complaint).where(Complaint.complaint_id == complaint_id, Complaint.store_id == store_id)
    return _record_decision(session, query, "open", decision.status, "retailer", store_id, decision.reason)


@decision_router.get("/admin/complaints")
def list_admin_complaints(session: Database, actor: Admin) -> list[ComplaintView]:
    rows = session.scalars(
        select(Complaint)
        .where(Complaint.decisions.any(ComplaintDecision.status == "escalated"))
        .order_by(Complaint.complaint_id.desc())
    ).all()
    return [ComplaintView.model_validate(row) for row in rows]


@decision_router.get("/admin/complaints/{complaint_id}")
def admin_review(complaint_id: int, session: Database, actor: Admin) -> ComplaintView:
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
def admin_resolution(complaint_id: int, decision: DecisionRequest, session: Database, actor: Admin) -> ComplaintView:
    admin_id = str(actor.id)
    query = select(Complaint).where(Complaint.complaint_id == complaint_id)
    return _record_decision(session, query, "escalated", "resolved", "administrator", admin_id, decision.reason)

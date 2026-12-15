from fastapi import APIRouter, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.controllers.verification import Admin
from app.core.auth import Database, Retailer, Supplier
from app.models.complaints import Complaint, ComplaintDecision, SupplierReply
from app.services import audit
from app.services.complaints import find_order
from app.services.notifications import notify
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

    complaint = Complaint(
        order_id=order_id,
        order_line_id=report.order_line_id,
        store_id=store_id,
        supplier_id=order.supplier_id,
        description=report.description,
    )
    session.add(complaint)
    session.flush()
    audit.record(
        session,
        actor=actor,
        action="complaint_opened",
        record_type="complaint",
        record_id=complaint.complaint_id,
        after={"order_id": order_id, "status": complaint.status},
    )
    if order.supplier_id.isdigit():
        notify(
            session,
            business_id=int(order.supplier_id),
            category="complaint",
            title=f"New complaint #{complaint.complaint_id}",
            body=f"Retailer opened a complaint on order #{order_id}.",
            link="/complaints",
            related_type="complaint",
            related_id=complaint.complaint_id,
        )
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
    if complaint.store_id.isdigit():
        notify(
            session,
            business_id=int(complaint.store_id),
            category="complaint",
            title=f"Supplier replied to complaint #{complaint.complaint_id}",
            body=body.message[:200],
            link="/complaints",
            related_type="complaint",
            related_id=complaint.complaint_id,
        )
    view = ReplyView.model_validate(response)
    session.commit()
    return view


def _record_decision(session: Session, query, expected: str, status: str, role: str, actor: str, reason: str) -> ComplaintView:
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
    audit.record(
        session,
        actor_id=int(actor) if actor.isdigit() else None,
        actor_role=role,
        action=f"complaint_{status}",
        record_type="complaint",
        record_id=complaint.complaint_id,
        before={"status": expected},
        after={"status": status},
        detail=reason,
    )
    for target_str in (complaint.store_id, complaint.supplier_id):
        if target_str and target_str.isdigit() and target_str != actor:
            notify(
                session,
                business_id=int(target_str),
                category="complaint",
                title=f"Complaint #{complaint.complaint_id} {status}",
                body=reason[:200],
                link="/complaints",
                related_type="complaint",
                related_id=complaint.complaint_id,
            )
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

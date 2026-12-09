from collections.abc import Callable

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session

from .models import Complaint, ComplaintDecision
from .views import ComplaintView, DecisionRequest, RetailerDecision


def decision_router(
    engine: Engine | Callable[[], Engine], current_store: Callable[[], str], current_admin: Callable[[], str]
) -> APIRouter:
    router = APIRouter(tags=["Complaint decisions"])

    def record(query, expected: str, status: str, role: str, actor: str, reason: str) -> ComplaintView:
        with Session(engine() if callable(engine) else engine) as session, session.begin():
            complaint = session.scalar(query.with_for_update())
            if complaint is None:
                raise HTTPException(404, "Complaint not found")
            if complaint.status != expected:
                raise HTTPException(409, f"Complaint must be {expected} for this action")
            complaint.status = status
            session.add(ComplaintDecision(
                complaint_id=complaint.complaint_id, status=status, actor_role=role, actor_id=actor, reason=reason
            ))
            session.flush()
            return ComplaintView.model_validate(complaint)

    @router.post("/complaints/{complaint_id}/decisions")
    def retailer_decision(
        complaint_id: int, decision: RetailerDecision, store_id: str = Depends(current_store)
    ) -> ComplaintView:
        query = select(Complaint).where(Complaint.complaint_id == complaint_id, Complaint.store_id == store_id)
        return record(query, "open", decision.status, "retailer", store_id, decision.reason)

    @router.get("/admin/complaints/{complaint_id}")
    def admin_review(complaint_id: int, admin_id: str = Depends(current_admin)) -> ComplaintView:
        with Session(engine() if callable(engine) else engine) as session:
            complaint = session.scalar(select(Complaint).where(
                Complaint.complaint_id == complaint_id,
                Complaint.decisions.any(ComplaintDecision.status == "escalated"),
            ))
            if complaint is None:
                raise HTTPException(404, "Escalated complaint not found")
            return ComplaintView.model_validate(complaint)

    @router.post("/admin/complaints/{complaint_id}/resolution")
    def admin_resolution(
        complaint_id: int, decision: DecisionRequest, admin_id: str = Depends(current_admin)
    ) -> ComplaintView:
        query = select(Complaint).where(Complaint.complaint_id == complaint_id)
        return record(query, "escalated", "resolved", "administrator", admin_id, decision.reason)

    return router

from collections.abc import Callable

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session

from .models import Complaint, SupplierReply
from .orders import ComplaintOrder
from .views import ComplaintView, OpenComplaint, ReplyRequest, ReplyView


def complaints_router(
    engine: Engine | Callable[[], Engine],
    current_store: Callable[[], str],
    find_order: Callable[[str], ComplaintOrder | None],
) -> APIRouter:
    router = APIRouter(tags=["Retailer complaints"])

    @router.post("/orders/{order_id}/complaints", status_code=201)
    def open_complaint(order_id: str, report: OpenComplaint, store_id: str = Depends(current_store)) -> ComplaintView:
        order = find_order(order_id)
        if order is None or order.store_id != store_id:
            raise HTTPException(status_code=404, detail="Order not found")
        if report.order_line_id is not None and report.order_line_id not in order.line_ids:
            raise HTTPException(status_code=422, detail="Selected line does not belong to this order")

        with Session(engine() if callable(engine) else engine) as session, session.begin():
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

    @router.get("/complaints/{complaint_id}")
    def read_complaint(complaint_id: int, store_id: str = Depends(current_store)) -> ComplaintView:
        with Session(engine() if callable(engine) else engine) as session:
            complaint = session.scalar(
                select(Complaint).where(Complaint.complaint_id == complaint_id, Complaint.store_id == store_id)
            )
            if complaint is None:
                raise HTTPException(status_code=404, detail="Complaint not found")
            return ComplaintView.model_validate(complaint)

    return router


def supplier_complaints_router(engine: Engine | Callable[[], Engine], current_supplier: Callable[[], str]) -> APIRouter:
    router = APIRouter(prefix="/supplier/complaints", tags=["Supplier complaints"])

    def assigned_complaint(session: Session, complaint_id: int, supplier_id: str) -> Complaint:
        complaint = session.scalar(
            select(Complaint).where(Complaint.complaint_id == complaint_id, Complaint.supplier_id == supplier_id)
        )
        if complaint is None:
            raise HTTPException(status_code=404, detail="Complaint not found")
        return complaint

    @router.get("/{complaint_id}")
    def read_assigned(complaint_id: int, supplier_id: str = Depends(current_supplier)) -> ComplaintView:
        with Session(engine() if callable(engine) else engine) as session:
            return ComplaintView.model_validate(assigned_complaint(session, complaint_id, supplier_id))

    @router.post("/{complaint_id}/replies", status_code=201)
    def reply(complaint_id: int, body: ReplyRequest, supplier_id: str = Depends(current_supplier)) -> ReplyView:
        with Session(engine() if callable(engine) else engine) as session, session.begin():
            complaint = assigned_complaint(session, complaint_id, supplier_id)
            response = SupplierReply(complaint_id=complaint.complaint_id, supplier_id=supplier_id, message=body.message)
            session.add(response)
            session.flush()
            return ReplyView.model_validate(response)

    return router

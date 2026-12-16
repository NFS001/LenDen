"""Delivery quantity challenges. A driver statement alone never changes credit."""
from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select

from app.controllers.delivery import current_driver, Credentials
from app.controllers.ledger import Verified
from app.controllers.verification import Admin
from app.core.auth import Database, Supplier
from app.models.complaints import Complaint, ComplaintDecision
from app.models.core import Order, OrderItem, StockAllocation, Product
from app.models.delivery import DeliveryProof
from app.models.routing import DeliveryStop, DeliveryPlan
from app.models.ledger import LedgerCorrection, Inspection
from app.models.returns import DeliveryReceipt, ReturnCase
from app.services.activity import notify, audit
from app.services.catalogue import PathID

router = APIRouter(tags=["Delivery quantity review"])


def load(session, cid, actor, lock=True):
    c = session.get(Complaint, cid, with_for_update=lock)
    if not c or (actor.role != "admin" and str(actor.id) !=
                 {"retailer": c.store_id, "supplier": c.supplier_id}.get(actor.role)):
        raise HTTPException(404, "Complaint not found")
    order = session.get(Order, int(c.order_id), with_for_update=lock)
    review = (order.quantity_review or {})
    return c, order, review if review.get("case") == cid else {}


def save(session, order, case, record, state, reason):
    actor = session.info["audit_actor"]
    order.quantity_review = {**record, "state": state, "case": case.complaint_id,
                             "updated": datetime.now(timezone.utc).isoformat()}
    audit(session, actor, "Quantity review " + state, f"Complaint {case.complaint_id}",
          dict(order=order.id, reason=reason, state=state))
    session.commit()
    return {"state": state}


@router.get("/complaints/{cid}/quantity")
def details(cid: PathID, session: Database, actor: Verified):
    c, order, review = load(session, cid, actor, False)
    return dict(review=review, ready=bool(session.get(DeliveryProof,order.id)))


@router.post("/supplier/complaints/{cid}/ask-driver")
def ask(cid: PathID, session: Database, actor: Supplier):
    c, order, review = load(session, cid, actor)
    proof = session.get(DeliveryProof, order.id)
    if c.status != "open" or review.get("state") != "reported" or not proof:
        raise HTTPException(409, "Wait for delivery proof and a missing quantity report.")
    plan = session.scalar(select(DeliveryPlan).join(DeliveryStop).where(DeliveryStop.order_id==order.id))
    driver = plan.completed_driver_id or plan.driver_id
    if not driver:
        raise HTTPException(409, "No driver assigned.")
    units = next((q["units"] for q in proof.quantities if q["line_id"]==review["line"]
                  and q["product_id"]==review["product"]), None)
    if units is None:
        raise HTTPException(409, "No matching proof.")
    return save(session,order,c,dict(review,driver=driver,proof=units,driver_name=proof.driver_reference,
                delivered_at=proof.delivered_at.isoformat()),"asked","Supplier requested a count")


@router.get("/driver/quantity-checks")
def checks(session: Database, credentials: Credentials):
    driver = current_driver(session, credentials)
    rows=session.scalars(select(Order).join(Complaint,Complaint.complaint_id==Order.quantity_review["case"].as_integer())
        .where(Order.supplier_id==driver.supplier_id, Order.quantity_review["driver"].as_integer()==driver.id,
               Order.quantity_review["state"].as_string()=="asked",Complaint.status=="open"))
    return [dict(order=o.id,case=o.quantity_review["case"],name=o.quantity_review["name"],
                 delivered_at=o.quantity_review["delivered_at"]) for o in rows]


class Statement(BaseModel):
    units: int = Field(ge=0, strict=True)
    note: str = Field(min_length=3,max_length=500)


@router.post("/driver/quantity-checks/{cid}")
def statement(cid: PathID, data: Statement, session: Database, credentials: Credentials):
    driver=current_driver(session,credentials)
    c=session.get(Complaint,cid,with_for_update=True)
    if not c or c.supplier_id!=str(driver.supplier_id):
        raise HTTPException(404,"Request not found")
    o=session.get(Order,int(c.order_id),with_for_update=True)
    r=o.quantity_review or {}
    if r.get("case")!=cid or r.get("driver")!=driver.id or r.get("state")!="asked" or c.status!="open":
        raise HTTPException(409,"Request unavailable")
    if data.units>r["expected"] or len(data.note.strip())<3:
        raise HTTPException(422,"Check the count and statement.")
    notify(session,o.supplier_id,"complaints","complaints","Driver replied",r["name"],ref=cid)
    return save(session,o,c,dict(r,units=data.units,note=data.note.strip()),"answered",data.note)


class Evidence(BaseModel):
    reason: str = Field(min_length=5, max_length=600)


@router.post("/supplier/complaints/{cid}/escalate")
def escalate(cid: PathID, data: Evidence, session: Database, actor: Supplier):
    c,o,r=load(session,cid,actor)
    if (c.status!="open" or r.get("state")!="answered" or not r["units"]==r["proof"]==r["expected"]
            or len(data.reason.strip())<5):
        raise HTTPException(409,"Escalation requires matching full delivery counts and evidence.")
    c.status="escalated"
    session.add(ComplaintDecision(complaint_id=cid,status=c.status,actor_role="supplier",
                                  actor_id=str(actor.id),reason=data.reason))
    return save(session,o,c,dict(r,evidence=data.reason),"escalated",data.reason)


class Verdict(Evidence):
    action: Literal["verify","dismiss","overturn"]


@router.post("/admin/complaints/{cid}/quantity")
def decide(cid: PathID, data: Verdict, session: Database, actor: Admin):
    c,o,r=load(session,cid,actor)
    if len(data.reason.strip())<5:
        raise HTTPException(422,"Explain the evidence reviewed.")
    if data.action=="overturn":
        if r.get("state")!="verified":
            raise HTTPException(409,"No verified decision to overturn.")
    elif r.get("state")!="escalated" or c.status!="escalated":
        raise HTTPException(409,"No pending escalation.")
    if data.action=="verify":
        inspection=session.get(Inspection,o.id)
        if (inspection and any(l.correct is not None and l.correct<l.expected or
                              l.accepted is not None and l.accepted<l.expected for l in inspection.lines)
                or session.scalar(select(ReturnCase.id).join(DeliveryReceipt).join(OrderItem)
                    .where(OrderItem.order_id==o.id,ReturnCase.status!="rejected"))
                or session.scalar(select(LedgerCorrection.id).where(LedgerCorrection.order_id==o.id,
                    LedgerCorrection.kind=="accepted_units",LedgerCorrection.status.in_(["pending","approved"])))
                or session.scalar(select(Complaint.complaint_id).where(Complaint.order_id==c.order_id,
                    Complaint.complaint_id!=cid,Complaint.status.in_(["open","escalated","pending_verification"])))):
            raise HTTPException(409,"Conflicting evidence. Review the inspection, returns and corrections.")
    state={"verify":"verified","dismiss":"dismissed","overturn":"overturned"}[data.action]
    c.status="resolved"
    session.add(ComplaintDecision(complaint_id=cid,status=state,actor_role="administrator",
                                  actor_id=str(actor.id),reason=data.reason))
    return save(session,o,c,dict(r,decision=data.reason),state,data.reason)


def record_shortage(session, order, complaint, data):
    allocation=session.scalar(select(StockAllocation).join(OrderItem).where(
        OrderItem.order_id==order.id, StockAllocation.item_id==data.line_id, StockAllocation.product_id==data.product_id))
    if not allocation or order.delivery_stage not in ("arrived","delivered_in_inspection"):
        raise HTTPException(422,"Choose a delivered product.")
    expected=allocation.packs*allocation.units_per_pack
    if data.missing>expected or (order.quantity_review or {}).get("state")=="verified":
        raise HTTPException(409,"Check the missing quantity or existing decision.")
    order.quantity_review=dict(case=complaint.complaint_id, state="reported",line=data.line_id,
        product=data.product_id,name=session.get(Product,data.product_id).name,
        expected=expected,received=expected-data.missing)

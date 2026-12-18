"""Delivery quantity challenges. A driver statement alone never changes credit."""
from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select

from app.controllers.delivery import current_driver, Credentials
from app.controllers.ledger import Verified
from app.controllers.verification import Admin
from app.core.auth import Database, Retailer, Supplier
from app.models.complaints import Complaint, ComplaintDecision
from app.models.core import Order, OrderItem, StockAllocation, Product
from app.models.delivery import DeliveryProof
from app.models.routing import DeliveryStop, DeliveryPlan
from app.models.ledger import LedgerCorrection, Inspection
from app.models.returns import DeliveryReceipt, ReturnCase
from app.services.activity import notify, audit
from app.services.catalogue import PathID
from app.views.complaints import Shortage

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
    proof=session.get(DeliveryProof,order.id)
    plan=session.scalar(select(DeliveryPlan).join(DeliveryStop).where(DeliveryStop.order_id==order.id))
    lines = [dict(line_id=a.item_id, product_id=a.product_id, expected=a.packs*a.units_per_pack)
             for a in session.scalars(select(StockAllocation).join(OrderItem).where(OrderItem.order_id==order.id))]
    return dict(lines=lines, review=evidence(session,order,review) if review else {},ready=bool(proof),
        otp_verified=bool(proof and (order.delivery_challenge or {}).get("verified")),
        route=plan.id if plan else None, delivered_at=proof.delivered_at if proof else None,
        driver=(plan.completed_driver_id or plan.driver_id) if plan else None,
        driver_name=proof.driver_reference if proof else None, quantities=proof.quantities if proof else [],
        products={p.product_id:p.product_name for line in order.items for p in (line,line.replacement) if p},
        photos=(order.dispute_photos or {}).get(str(cid),{}),
        timeline=[dict(at=c.created_at,status="reported")]+[dict(at=d.created_at,status=d.status) for d in c.decisions])


def evidence(session,order,r):
    proof=session.get(DeliveryProof,order.id)
    plan=session.scalar(select(DeliveryPlan).join(DeliveryStop).where(DeliveryStop.order_id==order.id))
    if not proof or not plan:
        return r
    count=next((q["units"] for q in proof.quantities if q["line_id"]==r["line"] and q["product_id"]==r["product"]),None)
    return dict(r,driver=plan.completed_driver_id or plan.driver_id,proof=count,driver_name=proof.driver_reference,
                delivered_at=proof.delivered_at.isoformat())


class Photo(BaseModel):
    image: str = Field(max_length=700000)


@router.post("/complaints/{cid}/photo")
def attach(cid: PathID, data: Photo, session: Database, actor: Retailer):
    complaint, order, _ = load(session, cid, actor)
    if complaint.status == "resolved":
        raise HTTPException(403, "Cannot attach a photo.")
    attach_retailer_photo(order, cid, data.image)
    session.commit()
    return {"saved": True}


def attach_retailer_photo(order: Order, cid: int, image: str):
    import base64, io
    from PIL import Image, ImageOps

    photos = dict(order.dispute_photos or {})
    current = photos.get(str(cid), {})
    if "retailer" in current:
        raise HTTPException(409, "Photo already attached.")
    try:
        with Image.open(io.BytesIO(base64.b64decode(image,validate=True)),formats=["JPEG","PNG"]) as img:
            if img.width*img.height>12000000:
                raise ValueError
            img.thumbnail((1000,1000))
            out=io.BytesIO()
            ImageOps.exif_transpose(img).convert("RGB").save(out,"JPEG",quality=76)
    except (OSError,ValueError,Image.DecompressionBombError):
        raise HTTPException(422,"Choose a smaller JPEG or PNG.")
    photos[str(cid)] = {**current, "retailer": base64.b64encode(out.getvalue()).decode()}
    order.dispute_photos = photos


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
    r=evidence(session,o,r) if r else {}
    if c.status!="open" or r.get("state")=="approved" or not r or r.get("proof") is None or len(data.reason.strip())<5:
        raise HTTPException(409,"Add evidence after the driver completes delivery.")
    c.status="escalated"
    session.add(ComplaintDecision(complaint_id=cid,status=c.status,actor_role="supplier",
                                  actor_id=str(actor.id),reason=data.reason))
    return save(session,o,c,dict(r,evidence=data.reason),"escalated",data.reason)


class Verdict(Evidence):
    action: Literal["verify","dismiss","overturn","driver","supplier"]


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
    if data.action=="supplier":
        return approve(session, actor, c, o, r, r["received"], data.reason)
    if data.action=="verify":
        if r.get("proof")!=r["expected"] or r.get("units",r["expected"])!=r["expected"]:
            raise HTTPException(409,"The proof does not support a full delivery.")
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
    state={"driver":"driver_incident","supplier":"claim_upheld","verify":"verified","dismiss":"dismissed","overturn":"overturned"}[data.action]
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
    if data.missing>expected or (order.quantity_review or {}).get("state") in ("verified","adjusted","approved","reported","asked","answered","escalated"):
        raise HTTPException(409,"Check the missing quantity or existing decision.")
    from decimal import Decimal, ROUND_HALF_UP
    line=session.get(OrderItem,data.line_id)
    pricing=line if line.product_id==data.product_id else line.replacement
    amount=(pricing.unit_price*data.missing/allocation.units_per_pack).quantize(Decimal("0.01"),rounding=ROUND_HALF_UP)
    order.quantity_review=dict(amount=str(amount),case=complaint.complaint_id, state="reported",line=data.line_id,
        product=data.product_id,name=session.get(Product,data.product_id).name,
        expected=expected,received=expected-data.missing)


@router.get("/supplier/driver-incidents")
def incidents(session: Database,actor: Supplier):
    return [dict(order=o.id,driver=o.quantity_review.get("driver"),reason=o.quantity_review["decision"])
        for o in session.scalars(select(Order).where(Order.supplier_id==actor.id,
                Order.quantity_review["state"].as_string()=="driver_incident"))]


class Count(BaseModel):
    received: int = Field(ge=0, strict=True)


def record_action(session, actor, case, order, reason):
    session.add(ComplaintDecision(complaint_id=case.complaint_id, status=case.status,
        actor_role="administrator" if actor.role=="admin" else actor.role,
        actor_id=str(actor.id), reason=reason))
    for uid in (order.retailer_id, order.supplier_id):
        if uid != actor.id:
            notify(session, uid, "complaints", "complaints", "Delivery quantity updated",
                   reason, ref=case.complaint_id)


@router.post("/retailer/complaints/{cid}/count")
def count(cid: PathID, data: Shortage, session: Database, actor: Retailer):
    c,o,r = load(session,cid,actor)
    if c.status!="open" or r or not session.get(DeliveryProof,o.id):
        raise HTTPException(409,"Check the open complaint and delivery proof.")
    record_shortage(session,o,c,data)
    reason = f"Retailer reported {data.missing} missing units"
    record_action(session, actor, c, o, reason)
    return save(session,o,c,o.quantity_review,"reported",reason)


def approve(session,actor,c,o,r,received,reason):
    if ("payments" not in session.info.get("staff_rights",["payments"])
            or (actor.role,c.status) not in (("supplier","open"),("admin","escalated"))):
        raise HTTPException(403,"This decision requires payment permission and an active complaint.")
    if r.get("state") not in ("reported","answered","asked","escalated") or r["received"]!=received:
        raise HTTPException(409,"Refresh the reported quantities.")
    proof = session.get(DeliveryProof, o.id)
    if not proof or not any(item["line_id"]==r["line"] and item["product_id"]==r["product"]
                            and item["units"]>=received for item in proof.quantities):
        raise HTTPException(409,"Review the delivery proof first.")
    record_action(session,actor,c,o,reason)
    return save(session,o,c,dict(r,approved_by=actor.id,decision=reason),"approved",reason)


@router.post("/supplier/complaints/{cid}/approve-shortage")
def accept(cid: PathID, data: Count, session: Database, actor: Supplier):
    c,o,r = load(session,cid,actor)
    return approve(session,actor,c,o,r,data.received,f"Approved {data.received} received units")


@router.post("/retailer/complaints/{cid}/settle")
def confirm(cid: PathID, data: Count, session: Database, actor: Retailer):
    from app.services.shortages import settle
    c,o,r = load(session,cid,actor)
    if "staff_rights" in session.info and not {"inventory","payments"}.issubset(session.info["staff_rights"]):
        raise HTTPException(403,"Inventory and payment permissions required.")
    if c.status not in ("open","escalated") or r.get("state")!="approved" or data.received!=r["received"]:
        raise HTTPException(409,"Check the approved count first.")
    settle(session,o,c,r,actor)
    reason = f"Confirmed {data.received} received units and adjusted billing"
    record_action(session, actor, c, o, reason)
    return save(session,o,c,o.quantity_review,"adjusted",reason)


@router.post("/admin/complaints/{cid}/reopen")
def reopen(cid: PathID, data: Evidence, session: Database, actor: Admin):
    c,o,r = load(session,cid,actor)
    if (c.status!="resolved" or r.get("state") not in ("reported","claim_upheld") or
            len(data.reason.strip())<5 or session.scalar(select(Complaint.complaint_id).where(
                Complaint.order_id==c.order_id,Complaint.status!="resolved"))):
        raise HTTPException(409,"Review existing complaints first.")
    c.status="open"
    record_action(session,actor,c,o,data.reason)
    return save(session,o,c,r,"reported",data.reason)


@router.get("/admin/payment-discrepancies")
def discrepancies(session: Database, actor: Admin):
    from sqlalchemy import func
    from app.models.invoicing import Invoice, PaymentRecord
    from app.controllers.demo_payments import PROVIDER
    pending = select(func.coalesce(func.sum(PaymentRecord.amount),0)).where(
        PaymentRecord.supplier_order_id==Order.id, PaymentRecord.supplier_id==Order.supplier_id,
        PaymentRecord.retailer_id==Order.retailer_id, PaymentRecord.provider==PROVIDER,
        PaymentRecord.is_test.is_(True), PaymentRecord.confirmation_status=="test_confirmed",
        PaymentRecord.reconciled_at.is_(None)).scalar_subquery()
    rows=[]
    for order,invoice,case,held in session.execute(select(Order,Invoice.id,Complaint,pending)
            .outerjoin(Invoice,Invoice.supplier_order_id==Order.id)
            .outerjoin(Complaint,Complaint.complaint_id==Order.quantity_review["case"].as_integer())
            .where(Order.delivery_stage=="delivered_in_inspection").order_by(Order.id.desc())):
        r=order.quantity_review or {}
        issues=[]
        cash=order.cash or {}
        legacy=case and case.status=="resolved" and r.get("state") in ("reported","claim_upheld")
        if legacy:
            issues.append("Closed claim without adjustment")
        elif case and case.status!="resolved":
            issues.append("Confirm adjusted delivery" if r.get("state")=="approved" else "Review missing units")
        if not invoice:
            issues.append("Waiting for delivery confirmation")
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

"""Order detail, receipt confirmation, merchant terms and cash custody."""
from datetime import datetime, timezone
from decimal import Decimal
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field, ConfigDict
from sqlalchemy import func, select
from app.core.auth import Database, Supplier, Retailer
from app.core.environment import registration_mode
from app.controllers.delivery import Credentials, driver_order, delivery_view
from app.controllers.ledger import Trader, Verified
from app.controllers.verification import Admin
from app.controllers.demo_payments import summary, release
from app.models.core import Order, Product
from app.services.receipt_state import receipt_state
from app.models.delivery import DeliveryProof
from app.models.invoicing import Invoice
from app.models.ledger import Inspection
from app.models.routing import DeliveryStop, DeliveryPlan, FleetDriver
from app.services import inspections
from app.services.orders import order_view, owned_order, add_history
from app.services.invoicing import invoice_view, load_invoice
from app.services.standing import standing, projected
from app.services.catalogue import PathID
from app.views.ledger import Receipt

router = APIRouter(tags=["Order and settlement"])


class Terms(BaseModel):
    advance_percent: int = Field(ge=1, le=99)
    credit_days: int = Field(ge=1, le=90)


@router.get("/supplier/terms")
def terms(supplier: Supplier):
    return Terms.model_validate(supplier, from_attributes=True)


@router.put("/supplier/terms")
def configure(session: Database, supplier: Supplier, data: Terms):
    if session.info.get("staff_pricing") is False:
        raise HTTPException(403, "Pricing permission required")
    supplier.advance_percent = data.advance_percent
    supplier.credit_days = data.credit_days
    session.commit()
    return data


@router.get("/account/standing")
def account(session: Database, actor: Trader):
    return standing(session,actor)


def routine(session, order, retailer):
    if receipt_state(session, order) != "ready":
        return None
    check = inspections.assign(session, order.id, retailer, None)
    check.witnessed_at = session.get(DeliveryProof,order.id).delivered_at
    check.witness_evidence = "Driver proof and retailer receipt"
    for line in check.lines:
        line.delivered = line.correct = line.expected
        line.observation = "correct"
    data = Receipt(evidence="Retailer confirmed complete delivery", lines=[
        dict(allocation_id=line.allocation_id, accepted=line.expected, reason="accepted") for line in check.lines])
    invoice = inspections.finalize(session,order,check,retailer,data)
    release(session,order,invoice)
    add_history(order,retailer,"receipt_confirmed")
    return invoice


@router.post("/retailer/orders/{order_id}/confirm-delivery")
def confirm(order_id: PathID, session: Database, retailer: Retailer):
    order = owned_order(session,retailer,order_id,lock=True)
    invoice = session.scalar(select(Invoice).filter_by(supplier_order_id=order.id))
    if invoice:
        release(session,order,invoice)
    else:
        invoice = routine(session,order,retailer)
    if not invoice:
        raise HTTPException(409,"This delivery needs independent inspection. Contact an administrator.")
    result = {"invoice":invoice.invoice_number}
    session.commit()
    return result


def snapshot(session,order,driver=False):
    stop = session.scalar(select(DeliveryStop).filter_by(order_id=order.id))
    plan = session.get(DeliveryPlan,stop.plan_id) if stop else None
    invoice = session.scalar(select(Invoice).filter_by(supplier_order_id=order.id))
    check = session.get(Inspection,order.id)
    view = order_view(order)
    info = dict(id=order.id, supplier=view.supplier_name, shop=view.retailer_name,
                method=order.payment_method, delivery=delivery_view(session,order),
                plan=plan.id if plan else None, driver=plan.driver_reference if plan else None,
                confirmed=bool(invoice), inspection=bool(check and check.agent_id))
    payment = summary(session,order) if not driver or order.payment_method in ("cod","advance_cod") else None
    if order.payment_method in ("cod","advance_cod"):
        info["collect"] = payment["cash_due"]
        info["cash"] = order.cash if not driver else {k:v for k,v in order.cash.items() if k in ("driver","matched","review")}
    if driver:
        info["cargo"] = [dict(product_name=p.product_name, packs=count, pack_label=p.pack_label)
                          for i in view.items for p, count in [(i,i.confirmed_packs),
                          (i.replacement,i.replacement.quantity if i.replacement and i.replacement.status=="approved" else 0)] if count]
        return info
    info["adjustment"] = (order.quantity_review or {}).get("adjustment")
    info.update(order=view, invoice=invoice_view(session, load_invoice(session,invoice.id)) if invoice else None,
                balance=projected(session,invoice) if invoice else None,
                products={p.id:dict(image=p.image_path,bn=p.name_bn) for p in session.scalars(
                    select(Product).where(Product.id.in_([i.product_id for i in order.items])))},
                payment=payment if registration_mode()=="demo" else None)
    return info


@router.get("/orders/{order_id}/summary")
def details(order_id: PathID, session: Database, actor: Verified):
    if actor.role=="agent":
        raise HTTPException(403,"Financial information is private")
    order = inspections.order_for(session,order_id,actor)
    result = snapshot(session, order)
    if (actor.role in ("supplier", "retailer") and result["plan"]
            and order.status not in ("cancelled", "rejected")
            and "delivery" in session.info.get("staff_rights", ["delivery"])):
        result["driver_phone"] = session.scalar(
            select(FleetDriver.phone).join(
                DeliveryPlan, func.coalesce(DeliveryPlan.completed_driver_id, DeliveryPlan.driver_id) == FleetDriver.id
            )
            .where(DeliveryPlan.id == result["plan"], DeliveryPlan.supplier_id == order.supplier_id,
                   FleetDriver.status == "approved", FleetDriver.suspended.is_(False))
        )
        if result["driver_phone"]:
            from sqlalchemy import text
            result["can_message_driver"] = bool(session.scalar(text(
                "SELECT 1 FROM delivery_conversations WHERE order_id=:oid"), {"oid":order.id}))
    if "payments" not in session.info.get("staff_rights", ["payments"]):
        for field in ("adjustment", "payment", "invoice", "balance", "cash", "collect"):
            result.pop(field, None)
    return result


@router.get("/driver/orders/{order_id}/summary")
def driver_details(order_id: PathID, session: Database, credentials: Credentials):
    from sqlalchemy import text
    result = snapshot(session, driver_order(session,credentials,order_id)[2],True)
    result["can_message_driver"] = bool(session.scalar(text(
        "SELECT 1 FROM delivery_conversations WHERE order_id=:oid"), {"oid":order_id}))
    return result


class Amount(BaseModel):
    model_config = ConfigDict(extra="forbid")
    partial: bool = False
    amount: Decimal = Field(gt=0,max_digits=16,decimal_places=2,allow_inf_nan=False)


def cash_update(session,order,role,actor_id,amount,partial=False):
    if order.payment_method not in ("cod","advance_cod") or order.delivery_stage not in ("arrived","delivered_in_inspection"):
        raise HTTPException(409,"Cash can only be recorded at delivery for cash orders.")
    state = dict(order.cash)
    if role=="supplier" and state.get("matched") and amount!=Decimal(state["driver"]):
        raise HTTPException(409,"The handover amount must match the confirmed collection.")
    due = Decimal(state["driver"]) if state.get("matched") else summary(session,order)["cash_due"]
    if due is None:
        raise HTTPException(409,"Order is closed.")
    if amount > due:
        raise HTTPException(409, "Cash cannot exceed the amount due.")
    if role in state:
        if Decimal(state[role])!=amount:
            raise HTTPException(409,"Already recorded. Request a review for changes.")
        return {"review":state.get("review",False)}
    if role=="supplier" and (not state.get("matched") or not session.scalar(select(Invoice.id).filter_by(supplier_order_id=order.id))):
        raise HTTPException(409,"Wait for the driver, retailer and delivery confirmation.")
    now = datetime.now(timezone.utc).isoformat()
    state.update({role:str(amount),role+"_at":now,role+"_id":actor_id})
    if partial and 0 < amount < due and role!="supplier":
        state[role+"_partial"]=True
    counts = [Decimal(state[k]) for k in ("driver","retailer","supplier") if k in state]
    state["review"] = len(set(counts))>1 or any(
        Decimal(state[k])!=due and not state.get(k+"_partial") for k in ("driver","retailer","supplier") if k in state)
    if not state["review"] and "driver" in state and "retailer" in state:
        state.update(matched=True,matched_at=state.get("matched_at",now))
        if role=="supplier":
            state["settled"]=True
    order.cash=state
    from app.services.activity import notify
    for target in (order.supplier_id, order.retailer_id):
        notify(session,target,"payments","invoices",
               "Cash discrepancy" if state["review"] else "Supplier received cash" if state.get("settled")
               else "Cash confirmed" if state.get("matched") else "Cash reported",
               f"ORD-{order.id:05d} · ৳{amount}",order_id=order.id)
    if state.get("matched") and not state["review"]:
        from app.services.shortages import refund_excess
        invoice = session.scalar(select(Invoice).filter_by(supplier_order_id=order.id))
        release(session, order, invoice)
        refund_excess(session, order, invoice)
    session.commit()
    return {"review":state["review"]}


@router.post("/driver/orders/{order_id}/cash")
def collect(order_id: PathID, session: Database, credentials: Credentials, data: Amount):
    plan,_,order=driver_order(session,credentials,order_id)
    return cash_update(session,order,"driver",plan.driver_id or plan.completed_driver_id,data.amount,data.partial)


@router.post("/orders/{order_id}/cash")
def acknowledge(order_id: PathID, session: Database, actor: Trader, data: Amount):
    order=owned_order(session,actor,order_id,lock=True)
    return cash_update(session,order,actor.role,session.info.get("actor_id",actor.id),data.amount,data.partial)


@router.get("/admin/cash-reviews")
def reviews(session: Database, admin: Admin):
    return [dict(id=o.id,cash=o.cash) for o in session.scalars(select(Order).where(
        Order.cash["review"].as_boolean().is_(True)))]


class Resolution(BaseModel):
    reason: str = Field(min_length=5,max_length=500)


@router.post("/admin/orders/{order_id}/cash-review")
def resolve(order_id: PathID,session: Database,admin: Admin,data: Resolution):
    order=inspections.order_for(session,order_id,admin,lock=True)
    state=order.cash
    if not state.get("review"):
        raise HTTPException(409,"No discrepancy awaiting review.")
    history=state.get("history",[])+[dict(records={k:v for k,v in state.items() if k!="history"},
                reviewer=admin.id,reason=data.reason,at=datetime.now(timezone.utc).isoformat())]
    order.cash={"history":history}
    release(session, order, session.scalar(select(Invoice).filter_by(supplier_order_id=order.id)))
    session.commit()
    return {"review":False}


@router.get("/payments/advance-invoices")
def advance_documents(session: Database, actor: Trader):
    from app.models.invoicing import PaymentRecord
    from app.controllers.demo_payments import advance_invoice
    if "payments" not in session.info.get("staff_rights", ["payments"]):
        raise HTTPException(403, "Payment permission required.")
    owner = Order.supplier_id if actor.role == "supplier" else Order.retailer_id
    records = session.execute(select(Order, PaymentRecord, Invoice.invoice_number)
        .join(PaymentRecord, PaymentRecord.supplier_order_id == Order.id)
        .outerjoin(Invoice, Invoice.supplier_order_id == Order.id)
        .where(owner == actor.id, PaymentRecord.payment_phase == "advance",
               PaymentRecord.retailer_id == Order.retailer_id, PaymentRecord.supplier_id == Order.supplier_id,
               PaymentRecord.confirmation_status.in_(("test_confirmed", "verified")))
        .order_by(PaymentRecord.id.desc()))
    results=[]
    for order,payment,final in records:
        doc=dict(order.advance_document or advance_invoice(order,payment),final=final,
                 cancelled=order.status in ("cancelled","rejected"))
        if any("original" not in row for row in doc["lines"]):
            for row in doc["lines"]:
                matches=[p for item in order.items for p in (item,item.replacement)
                    if p and p.product_name==row["name"] and str(p.unit_price)==row["price"] and p.pack_label==row["pack"]]
                if len(matches)==1:
                    row.update(original=str(matches[0].list_price),offer=matches[0].offer_label)
        results.append(doc)
    return results


@router.post("/retailer/orders/{order_id}/cash-advance")
def request_cash_advance(order_id: PathID, session: Database, retailer: Retailer):
    from app.controllers.demo_payments import require_demo
    from app.services.activity import notify
    if "payments" not in session.info.get("staff_rights", ["payments"]):
        raise HTTPException(403, "Payment permission required.")
    require_demo()
    order = owned_order(session, retailer, order_id, lock=True)
    state = summary(session, order)
    if (order.payment_method not in ("advance_cod", "advance_credit") or state["phase"] != "advance"
            or not state["target"] or order.cash_request):
        raise HTTPException(409, "Cash advance unavailable.")
    order.cash_request = dict(amount=str(state["target"]), at=datetime.now(timezone.utc).isoformat())
    notify(session, order.supplier_id, "orders", "incoming", "Confirm cash advance", str(state["target"]), order_id=order.id)
    session.commit()
    return {"pending": True}


class CashDecision(BaseModel):
    received: bool


@router.post("/supplier/orders/{order_id}/cash-advance")
def confirm_cash_advance(order_id: PathID, session: Database, supplier: Supplier, data: CashDecision):
    from app.controllers.demo_payments import require_demo, advance_invoice, PROVIDER
    from app.models.invoicing import PaymentRecord
    from uuid import uuid4
    if "payments" not in session.info.get("staff_rights", ["payments"]):
        raise HTTPException(403, "Payment permission required.")
    require_demo()
    order = owned_order(session, supplier, order_id, lock=True)
    state = summary(session, order)
    if not order.cash_request or state["phase"] != "advance" or state["target"] != Decimal(order.cash_request["amount"]):
        raise HTTPException(409, "Cash advance unavailable.")
    order.cash_request = None
    if data.received:
        payment = PaymentRecord(supplier_order_id=order.id, retailer_id=order.retailer_id,
            supplier_id=order.supplier_id, provider=PROVIDER, payment_reference=f"SIM-{order.id}-{uuid4()}",
            channel="Cash", amount=state["target"], currency="BDT", payment_phase="advance", is_test=True,
            confirmation_status="test_confirmed", confirmed_at=datetime.now(timezone.utc))
        session.add(payment)
        session.flush()
        order.advance_document = advance_invoice(order, payment)
    add_history(order, supplier, "cash_advance_received" if data.received else "cash_advance_declined")
    session.commit()
    return {"received": data.received}


@router.post("/retailer/orders/{order_id}/refund-received")
def confirm_refund(order_id: PathID, session: Database, retailer: Retailer):
    from app.services.activity import notify
    if "payments" not in session.info.get("staff_rights",["payments"]):
        raise HTTPException(403,"Payment permission required.")
    order=owned_order(session,retailer,order_id,lock=True)
    review=order.quantity_review or {}
    item=review.get("adjustment") or {}
    if not item.get("refund"):
        raise HTTPException(409,"Only processed refunds can be confirmed.")
    if not item.get("received_at"):
        order.quantity_review = dict(review,adjustment=dict(item,received_at=datetime.now(timezone.utc).isoformat()))
        add_history(order,retailer,"refund_received",item["reference"])
        notify(session,order.supplier_id,"payments","invoices","Refund received",item["reference"],order_id=order.id)
        session.commit()
    return {"received":True}

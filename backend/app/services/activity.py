"""Persist activity on the same database transaction as each business change."""
from datetime import datetime, timezone
import json

from sqlalchemy import event, inspect, text
from sqlalchemy.orm import Session

from app.core.environment import registration_mode

CATEGORIES = ("orders", "inventory", "delivery", "payments", "complaints", "promotions", "security")
# Explicitly allow-list fields. Never snapshot request bodies or whole ORM objects.
FIELDS = {
    "Business": "verification_status verified suspended staff_active pricing_allowed permissions session_version",
    "FleetDriver": "status suspended available session_version",
    "StockMovement": "item_id quantity_change movement_type",
    "StockBalance": "quantity",
    "Product": "price_per_pack retail_price available_packs active",
    "Offer": "product_id percent_off minimum_packs target_areas starts_at expires_at",
    "Order": "status delivery_stage cash",
    "OrderItem": "order_id product_id quantity unit_price confirmed_packs",
    "OrderHistory": "order_id event status",
    "Replacement": "item_id status product_id quantity",
    "Invoice": "supplier_order_id net_total paid_amount due_date status",
    "PaymentRecord": "supplier_order_id invoice_id amount confirmation_status payment_phase reconciled_at",
    "InvoiceAdjustment": "invoice_id amount",
    "Inspection": "agent_id witnessed_at confirmed_at",
    "LedgerCorrection": "order_id status",
    "Complaint": "order_id status",
    "ComplaintDecision": "complaint_id status",
    "SupplierReply": "complaint_id",
    "ReturnCase": "receipt_id quantity status",
    "DeliveryPlan": "driver_id delivery_date",
    "DeliveryStop": "order_id plan_id",
    "ShopAnalyticsPermission": "supplier_id granted",
}


def audit(db, actor, action, subject, changes, flag=None):
    if action in ("Login failed", "Order cancelled", "Complaint created", "Ledger correction created"):
        recent = db.scalar(text("""SELECT count(*) FROM audit_events WHERE action=:action
            AND at>now()-interval '24 hours' AND (CASE WHEN :action='Login failed'
            THEN subject=:subject ELSE actor=:actor END)"""),
            dict(action=action, subject=subject, actor=actor[0]))
        if recent >= (4 if action=="Login failed" else 2):
            flag = "Repeated failed sign-ins" if action=="Login failed" else "Repeated " + action.lower()
            if action=="Login failed" and recent==4 and subject.startswith("Business "):
                notify(db,int(subject.split()[-1]),"security","verification","Repeated failed sign-ins",
                       "Review account access",level="urgent",personal=True)
    db.execute(text("""INSERT INTO audit_events(actor,actor_name,action,subject,changes,flag)
        VALUES (:actor,:name,:action,:subject,CAST(:changes AS jsonb),:flag)"""),
        dict(actor=actor[0],name=actor[1] or actor[0],action=action,subject=subject,
             changes=json.dumps(changes,default=str),flag=flag))


def notify(db, owner, category, page, title, detail="", level="info", order_id=None, ref=None, key=None, personal=False):
    db.execute(text("""INSERT INTO notices(recipient,category,page,title,detail,level,order_id,ref,dedup)
        SELECT id,:cat,:page,:title,:detail,:level,:oid,:ref,:key FROM businesses
        WHERE (id=:owner OR (:team AND represents_id=:owner AND staff_active AND verified))
        AND registration_mode=:mode AND (:cat='security' OR coalesce(preferences->>:cat,'true')!='false')
        AND (represents_id IS NULL OR :cap='' OR coalesce(permissions->>:cap,:fallback)='true')
        ON CONFLICT (recipient,dedup) DO NOTHING"""),
        dict(owner=owner,team=not personal,cat=category,page=page,title=title,detail=str(detail),level=level,
             oid=order_id,ref=str(ref) if ref is not None else None,key=key,mode=registration_mode(),
             cap={"inventory":"inventory","payments":"payments","delivery":"delivery","orders":"orders"}.get(category,""),
             fallback="false" if category=="payments" else "true"))


def promotion(db, oid, product, targets):
    name = db.scalar(text("SELECT name FROM products WHERE id=:p"),dict(p=product))
    from app.services.neighbourhoods import canonical
    for row in db.execute(text("""SELECT id,area FROM businesses WHERE role='retailer'
            AND verified AND NOT suspended AND represents_id IS NULL AND registration_mode=:mode"""),
            dict(mode=registration_mode())):
        if not targets or canonical(row.area) in targets:
            notify(db,row.id,"promotions","catalogue","New offer",name,ref=product,key=f"offer:{oid}")


def dispatch(db, obj, kind, new, changes):
    if kind=="Business":
        if not new and ("verification_status" in changes or "staff_active" in changes):
            notify(db,obj.id,"security","verification","Verification updated",obj.verification_status,personal=True)
        return
    if kind=="Offer" and new and (not obj.starts_at or obj.starts_at <= datetime.now(timezone.utc)):
        promotion(db,obj.id,obj.product_id,obj.target_areas)
    if kind=="StockBalance" and not new and obj.quantity<=0 and str(obj.store_id).isdigit():
        notify(db,int(obj.store_id),"inventory","inventory","Out of stock",obj.local_name or f"Item {obj.item_id}",
               "urgent",ref=obj.item_id,key=f"empty:{obj.item_id}")
    if kind=="SupplierReply":
        store = db.scalar(text("SELECT store_id FROM complaints WHERE complaint_id=:id"),dict(id=obj.complaint_id))
        if store and store.isdigit():
            notify(db,int(store),"complaints","complaints","Supplier replied",f"Case {obj.complaint_id}",ref=obj.complaint_id)
    if kind=="Complaint":
        for owner in (obj.store_id,obj.supplier_id):
            if str(owner).isdigit():
                notify(db,int(owner),"complaints","complaints","Complaint updated",
                       f"Case {obj.complaint_id} · {obj.status}", "info" if obj.status=="resolved" else "action",ref=obj.complaint_id)
    if kind not in ("OrderHistory","PaymentRecord","Invoice","Order","DeliveryStop","LedgerCorrection"):
        return
    if kind=="Order" and (new or "cash" not in changes):
        return
    oid = obj.id if kind=="Order" else getattr(obj,"order_id",None) or getattr(obj,"supplier_order_id",None)
    if not oid:
        return
    row = db.execute(text("SELECT retailer_id,supplier_id FROM orders WHERE id=:id"),dict(id=oid)).first()
    if not row:
        return
    detail=f"ORD-{oid:05d}"
    for recipient,retail in [(row.retailer_id,True),(row.supplier_id,False)]:
        page="orders" if retail else "incoming"
        category,level="orders","info"
        msg=detail
        if kind=="OrderHistory":
            name=obj.event
            title=name.replace("_"," ").capitalize()
            if name=="order_placed" and not retail:
                title,level="New order","action"
            if name=="fulfilment_recorded":
                title="Order "+obj.status.replace("_"," ")
            if name.startswith("return_"):
                page,category="returns","complaints"
                if not retail and name=="return_requested":
                    level="action"
            elif name=="inventory_received":
                page,category="inventory","inventory"
                if not retail:
                    continue
            elif name in ("on_route","arrived","delivered_in_inspection","receipt_confirmed","delivered"):
                page,category="delivery","delivery"
                title={"on_route":"On the way","delivered_in_inspection":"Delivered, awaiting confirmation"}.get(name,title)
                if retail and name=="delivered_in_inspection":
                    level="action"
            elif name=="replacement_proposed" and retail:
                level="action"
        elif kind=="DeliveryStop":
            category,page,title="delivery","delivery","Delivery assigned"
        else:
            category,page="payments","invoices"
            if kind=="Order":
                title="Cash discrepancy" if obj.cash.get("review") else "Cash updated"
                level="urgent" if obj.cash.get("review") else "info"
            elif kind=="PaymentRecord":
                title="Payment released" if obj.reconciled_at else "Payment updated"
                msg+=f" · ৳{obj.amount}"
            elif kind=="Invoice":
                title="Invoice issued" if new else "Invoice updated"
            else:
                title,page="Correction updated","finance"
        notify(db,recipient,category,page,title,msg,level,oid)


def safe(field,value):
    if field=="cash":
        return {k:v for k,v in (value or {}).items() if k in ("retailer","supplier","driver","matched","review")}
    return value


@event.listens_for(Session,"after_flush")
def log_changes(session, context):
    actor=session.info.get("audit_actor")
    if not actor:
        return
    db=session.connection()
    for obj in list(session.new)+list(session.dirty)+list(session.deleted):
        kind=type(obj).__name__
        if kind not in FIELDS:
            continue
        state=inspect(obj)
        new,deleted=obj in session.new,obj in session.deleted
        data={}
        for name in FIELDS[kind].split():
            if name not in state.attrs:
                continue
            h=state.attrs[name].history
            if new or deleted or h.has_changes():
                before=h.deleted[0] if h.deleted else state.dict.get(name) if deleted else None
                data[name]=[safe(name,before),None if deleted else safe(name,state.dict.get(name))]
        if not data and not (new or deleted):
            continue
        key="/".join(str(state.dict.get(col.key)) for col in state.mapper.primary_key)
        subject=f"{kind} {key}"
        import re
        label=re.sub(r"(?<!^)(?=[A-Z])"," ",kind).capitalize()
        action=label+(" created" if new else " removed" if deleted else " updated")
        flag=None
        if kind=="OrderHistory":
            action=obj.event.replace("_"," ").capitalize()
            subject=f"Order {obj.order_id}"
        if kind=="StockMovement" and abs(obj.quantity_change)>=100:
            flag="Large stock movement"
        if kind=="Product" and "price_per_pack" in data:
            old,price=data["price_per_pack"]
            if old and price is not None and abs(price-old)*100>=old*25:
                flag="Price changed by at least 25%"
        if kind=="Order" and obj.cash and obj.cash.get("review"):
            flag="Cash discrepancy"
        audit(db,actor,action,subject,data,flag)
        if not deleted:
            dispatch(db,obj,kind,new,data)


def sweep_activity(session):
    from datetime import timedelta
    from app.models.invoicing import Invoice
    from app.models.core import Offer
    from app.services.credit_policy import DHAKA
    from app.services.standing import projected
    from sqlalchemy import select
    now=datetime.now(timezone.utc)
    today=now.astimezone(DHAKA).date()
    if not session.scalar(text("SELECT pg_try_advisory_xact_lock(1430516)")):
        return
    for offer in session.scalars(select(Offer).where(Offer.starts_at<=now,Offer.expires_at>now)):
        promotion(session,offer.id,offer.product_id,offer.target_areas)
    active_due=[]
    for bill in session.scalars(select(Invoice).where(Invoice.due_date<=today+timedelta(days=3))):
        facts=projected(session,bill)
        if not facts["outstanding"]:
            continue
        due=facts.get("next_unpaid_deadline") or bill.due_date
        if isinstance(due,datetime):
            due=due.astimezone(DHAKA).date()
        days=(due-today).days
        if days>3:
            continue
        title="Payment overdue" if days<0 else "Payment due today" if days==0 else "Payment due soon"
        if days < -7:
            title="Overdue by more than a week"
        key=f"due:{bill.id}:{due}:{title}"
        active_due.append(key)
        owners=[bill.retailer_id]+([bill.supplier_id] if days<0 else [])
        for owner in owners:
            notify(session,owner,"payments","finance",title,
                   f"{bill.invoice_number} · ৳{facts['outstanding']} · {due}",
                   "urgent" if days<0 else "action",bill.supplier_order_id,key=key)
    session.execute(text("""UPDATE notices SET seen=true WHERE NOT seen AND dedup LIKE 'due:%'
        AND NOT(dedup=ANY(CAST(:keys AS text[])))"""),dict(keys=active_due))
    # Aggregate all local shops once instead of running a sales scan per shop.
    rows=session.execute(text("""
      WITH sales AS (SELECT item_id,sum(-quantity_change) AS sold FROM inventory_stock_movements
         WHERE movement_type='sale' AND recorded_at BETWEEN date_trunc('day',now())-interval '29 days' AND now()
         GROUP BY item_id),
      age AS (SELECT item_id,least(30,greatest(1,current_date-min(recorded_at)::date+1)) AS days
         FROM inventory_stock_movements GROUP BY item_id)
      SELECT b.id AS owner,p.name,s.item_id,s.quantity,p.id,
       greatest(p.minimum_packs,ceil((coalesce(sold,0)/coalesce(days,1)*(p.lead_time_days+7)-s.quantity)/p.units_per_pack)) AS packs,
       p.available_packs,p.minimum_packs,sold
       FROM inventory_stock_balances s JOIN products p ON p.id::text=s.sku_id
       JOIN businesses b ON b.id::text=s.store_id LEFT JOIN sales USING(item_id) LEFT JOIN age USING(item_id)
       WHERE b.verified AND NOT b.suspended AND b.registration_mode=:mode AND p.active
       AND s.quantity<=ceil(coalesce(sold,0)*p.lead_time_days/coalesce(days,1))"""),dict(mode=registration_mode()))
    active=[]
    for row in rows:
        key=f"low:{row.item_id}"
        active.append(key)
        packs=min(int(row.packs),row.available_packs)
        reorder=row.sold and packs>=row.minimum_packs
        notify(session,row.owner,"inventory","inventory","Reorder suggested" if reorder else "Low stock",
               row.name+(f" · {packs} packs" if reorder else ""),"action",ref=row.item_id,key=key)
    session.execute(text("""UPDATE notices SET dedup=NULL,seen=true WHERE dedup LIKE 'low:%'
        AND NOT(dedup=ANY(CAST(:active AS text[])))"""),dict(active=active))
    session.execute(text("""UPDATE notices n SET dedup=NULL,seen=true WHERE dedup LIKE 'empty:%'
        AND EXISTS (SELECT 1 FROM inventory_stock_balances s WHERE s.item_id::text=n.ref AND s.quantity>0)"""))

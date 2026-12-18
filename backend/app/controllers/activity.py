import asyncio
import json
from typing import Literal

from app.services.adapters.supabase import photo64
from fastapi import APIRouter, HTTPException, Request, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import select, text, update
from sqlalchemy.orm import Session

from app.controllers.verification import Admin
from app.core.auth import Account, Database
from app.core.environment import registration_mode
from app.models.core import Business
from app.models.routing import FleetDriver
from app.services.access import effective, RIGHTS
from app.services.activity import audit, notify, CATEGORIES
from app.services.catalogue import PathID

router=APIRouter(tags=["Activity and administration"])


def check(account):
    if account.role not in ("supplier","retailer") or (account.represents_id and not account.staff_active):
        raise HTTPException(403,"A business account is required.")


def scope(account):
    rights=effective(account)
    blocked=[k for k in ("inventory","orders","delivery","payments") if k not in rights] if account.represents_id else []
    if "orders" in blocked:
        blocked.append("complaints")
    return dict(uid=account.id,blocked=blocked)


VISIBLE="recipient=:uid AND NOT(category=ANY(CAST(:blocked AS text[])))"


@router.get("/activity")
def inbox(session: Database, account: Account, limit:int=Query(100,ge=1,le=500), before:int|None=None):
    check(account)
    args=scope(account)
    rows=session.execute(text(f"""SELECT id,at,category,page,title,detail,level,order_id,ref,seen
        FROM notices WHERE {VISIBLE} AND id<:cursor ORDER BY id DESC LIMIT :size"""),
        {**args,"cursor":before or 9223372036854775807,"size":limit}).mappings().all()
    badges=session.execute(text(f"""SELECT page,count(*) AS count,max(CASE level WHEN 'urgent' THEN 3
        WHEN 'action' THEN 2 ELSE 1 END) AS priority FROM notices WHERE {VISIBLE} AND NOT seen GROUP BY page"""),
        args).mappings().all()
    owner=account.represents_id or account.id
    tasks={}
    if account.verified:
        if account.role=="supplier" and "orders" in effective(account):
            tasks["incoming"]=session.scalar(text("SELECT count(*) FROM orders WHERE supplier_id=:id AND status='pending'"),dict(id=owner))
        if account.role=="retailer" and "payments" in effective(account):
            from app.services.standing import standing
            if standing(session,session.get(Business,owner))["overdue"]:
                tasks["finance"]=1
    return dict(items=[dict(r) for r in rows],badges=[dict(r) for r in badges],tasks=tasks,
                preferences=account.preferences,permissions=effective(account),staff=bool(account.represents_id))


class ReadChange(BaseModel):
    page:str|None=None
    seen:bool
    id:int|None=None


@router.put("/activity/read")
def read(data:ReadChange,session:Database,account:Account):
    check(account)
    if data.id is None and not data.seen:
        raise HTTPException(422,"Select a notice.")
    query="UPDATE notices SET seen=:seen WHERE "+VISIBLE+(" AND id=:id" if data.id is not None else "")
    if data.page is not None:
        query += " AND page=:page AND seen IS DISTINCT FROM :seen"
    changed=session.execute(text(query),{**scope(account),**data.model_dump()}).rowcount
    if data.id is not None and not changed:
        raise HTTPException(404,"Notice not found.")
    session.commit()
    return {"changed":changed}


@router.put("/activity/preferences")
def settings(data:dict[str,bool],session:Database,account:Account):
    check(account)
    if set(data)-set(CATEGORIES[:-1])-{"sound"}:
        raise HTTPException(422,"Security notices cannot be disabled.")
    account.preferences={**account.preferences,**data}
    session.commit()
    return account.preferences


@router.get("/activity/stream")
def stream(request:Request,session:Database,account:Account):
    check(account)
    uid,version,engine=account.id,account.session_version,session.get_bind()
    session.close()

    def state():
        with Session(engine) as db:
            user=db.get(Business,uid)
            if not user or user.session_version!=version or user.suspended:
                return None
            if user.represents_id and (not user.staff_active or db.get(Business,user.represents_id).suspended):
                return None
            return list(db.execute(text(f"""SELECT coalesce(max(id),0),count(*) FILTER(WHERE NOT seen)
                FROM notices WHERE {VISIBLE}"""),scope(user)).one())

    async def events():
        previous=None
        for _ in range(15):
            if await request.is_disconnected():
                break
            current=await asyncio.to_thread(state)
            if current!=previous or current is None:
                yield "data: "+json.dumps(current)+"\n\n"
                previous=current
            if current is None:
                break
            await asyncio.sleep(2)
    return StreamingResponse(events(),media_type="text/event-stream",
                             headers={"Cache-Control":"no-store","X-Accel-Buffering":"no"})


def summary(user):
    driver=isinstance(user,FleetDriver)
    return dict(id=user.id,name=user.name or "Driver",role="driver" if driver else user.role,
        email=None if driver else user.email, phone=user.phone, suspended=user.suspended,
        status=user.status if driver else user.verification_status,
        owner=user.supplier_id if driver else user.represents_id,
        staff=False if driver else bool(user.represents_id),area=None if driver else user.area,
        active=True if driver or not user.represents_id else user.staff_active,
        permissions=[] if driver else effective(user))


@router.get("/admin/accounts")
def accounts(session:Database,admin:Admin):
    users=session.scalars(select(Business).where(Business.registration_mode==registration_mode(),
        Business.role!="admin").order_by(Business.name)).all()
    drivers=session.scalars(select(FleetDriver).join(Business,Business.id==FleetDriver.supplier_id)
        .where(Business.registration_mode==registration_mode())).all()
    totals=session.execute(text("""SELECT
        (SELECT count(*) FROM complaints WHERE status='escalated') AS complaints,
        (SELECT count(*) FROM orders WHERE cash->>'review'='true') AS finance,
        (SELECT count(*) FROM audit_events a LEFT JOIN activity_reviews r ON r.event_id=a.id
            WHERE flag IS NOT NULL AND r.event_id IS NULL) AS audit""")).mappings().one()
    return dict(users=[summary(u) for u in [*users,*drivers]],rights=RIGHTS,queues=dict(totals))


class Reason(BaseModel):
    reason:str=Field(min_length=3,max_length=250,pattern=r"\S")


class Action(Reason):
    action:Literal["suspend","reinstate","revoke","permissions"]
    permissions:list[str]=[]


@router.get("/admin/accounts/{kind}/{uid}")
def account_details(kind:Literal["driver","business"],uid:PathID,session:Database,admin:Admin):
    from app.services.standing import standing

    driver=kind=="driver"
    model=FleetDriver if driver else Business
    user=session.get(model,uid)
    owner=session.get(Business,user.supplier_id) if driver and user else user
    if not owner or owner.role=="admin" or owner.registration_mode!=registration_mode():
        raise HTTPException(404,"Account not found.")
    role="driver" if driver else user.role
    events=session.execute(text("""SELECT id,action,at FROM audit_events
        WHERE actor=:actor OR subject=:record ORDER BY id DESC LIMIT 5"""),
        dict(actor=f"{role}:{uid}",record=f"{model.__name__} {uid}")).mappings().all()
    cases=0
    score={}
    if role in ("retailer","supplier") and not user.represents_id:
        score=standing(session,user)
        field="store_id" if role=="retailer" else "supplier_id"
        cases=session.scalar(text(f"SELECT count(*) FROM complaints WHERE {field}::text=:uid"),dict(uid=str(uid)))
    return dict(photo=photo64(user.profile_photo) if user.profile_photo else None,
        cases=cases,rating=score.get("rating"),warning=score.get("warning"),events=list(events))


@router.post("/admin/accounts/{kind}/{uid}")
def manage(kind:Literal["driver","business"],uid:PathID,data:Action,session:Database,admin:Admin):
    driver=kind=="driver"
    model=FleetDriver if driver else Business
    user=session.scalar(select(model).filter_by(id=uid).with_for_update())
    owner=session.get(Business,user.supplier_id) if driver and user else user
    if not owner or owner.role=="admin" or owner.registration_mode!=registration_mode():
        raise HTTPException(404,"Account not found.")
    before=summary(user)
    if data.action=="permissions":
        if driver or not user.represents_id or set(data.permissions)-set(RIGHTS.get(user.role,())):
            raise HTTPException(422,"Select valid staff permissions.")
        user.permissions={k:k in data.permissions for k in RIGHTS[user.role]}
        user.pricing_allowed="pricing" in data.permissions
    elif data.action!="revoke":
        user.suspended=data.action=="suspend"
    user.session_version+=1
    if not driver and not user.represents_id:
        session.execute(update(Business).where(Business.represents_id==uid).values(session_version=Business.session_version+1))
        session.execute(update(FleetDriver).where(FleetDriver.supplier_id==uid).values(session_version=FleetDriver.session_version+1))
    if not driver:
        notify(session,uid,"security","verification","Account access updated",data.action,personal=True)
    audit(session,session.info["audit_actor"],"Account "+data.action,f"{model.__name__} {uid}",
          dict(reason=data.reason,permissions=[before["permissions"],summary(user)["permissions"]]))
    session.commit()
    return summary(user)


@router.get("/admin/activity")
def history(session:Database,admin:Admin,q:str=Query("",max_length=120),flagged:bool=False,
            before:int=9223372036854775807,limit:int=Query(100,ge=1,le=1000)):
    rows=session.execute(text("""SELECT a.*, r.reason AS review, r.reviewer FROM audit_events a
        LEFT JOIN activity_reviews r ON a.id=r.event_id WHERE a.id<:before AND
        (NOT :flagged OR (a.flag IS NOT NULL AND r.event_id IS NULL))
        AND concat_ws(' ',a.actor_name,a.actor,a.action,a.subject,a.flag) ILIKE :search
        ORDER BY a.id DESC LIMIT :lim"""),dict(before=before,flagged=flagged,search=f"%{q}%",lim=limit))
    return [dict(row) for row in rows.mappings()]


@router.post("/admin/activity/{event_id}/review")
def review(event_id:PathID,data:Reason,session:Database,admin:Admin):
    result=session.execute(text("""INSERT INTO activity_reviews(event_id,reviewer,reason)
        SELECT id,:uid,:reason FROM audit_events WHERE id=:id AND flag IS NOT NULL
        ON CONFLICT DO NOTHING"""),dict(uid=admin.id,reason=data.reason,id=event_id))
    if not result.rowcount:
        raise HTTPException(409,"This event is not awaiting review.")
    audit(session,session.info["audit_actor"],"Flag reviewed",f"Event {event_id}",dict(reason=data.reason))
    session.commit()
    return {"reviewed":True}

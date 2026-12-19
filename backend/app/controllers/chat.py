"""Short-lived delivery chat. The realtime relay carries only refresh hints."""
from datetime import datetime, timezone
import hmac
import os
from uuid import UUID

import httpx
from fastapi import APIRouter, BackgroundTasks, HTTPException, Response
from pydantic import BaseModel, Field
from sqlalchemy import text

from app.core.auth import Database, token_secret
from app.controllers.delivery import Credentials, current_driver
from app.controllers.ledger import Verified
from app.services.adapters.supabase import PROJECT

router = APIRouter(tags=["Delivery messages"])


def topic(participant):
    return "dispatch-" + hmac.digest(token_secret().encode(), participant.encode(), "sha256").hex()


def signal(participants):
    key = os.getenv("SUPABASE_SECRET_KEY")
    if not key or os.getenv("LENDEN_TEST_DATABASE_URL"):
        return
    try:
        httpx.post(PROJECT + "/realtime/v1/api/broadcast", headers={"apikey": key},
                   json={"messages": [dict(topic=topic(p), event="refresh", payload={})
                                      for p in participants]}, timeout=3)
    except httpx.HTTPError:
        pass  # Clients also resync after reconnect and on a timer.


def participants(room):
    return [f"{role}:{room[role+'_id']}" for role in ("driver","supplier","retailer")]


def assignment(room):
    return topic(f"order:{room['order_id']}:{room['plan_id']}:{room['driver_id']}")


def scope(role):
    if role not in ("driver","supplier","retailer"):
        raise HTTPException(403, "Delivery access required.")
    return role + "_id=:uid"


def rooms(db, role, uid, response):
    response.headers["Cache-Control"] = "private, no-store"
    who = f"{role}:{uid}"
    rows = db.execute(text(f"""
        SELECT c.*, (SELECT delivery_date < (now() AT TIME ZONE 'Asia/Dhaka')::date
                       FROM delivery_plans WHERE id=c.plan_id) AS late,
            (SELECT count(*) FROM delivery_messages m WHERE m.order_id=c.order_id
            AND sender<>:who AND m.id>coalesce(r.last_id,0)) AS unread,
            (SELECT max(id) FROM delivery_messages m WHERE m.order_id=c.order_id) AS latest
        FROM delivery_conversations c LEFT JOIN delivery_message_reads r
          ON c.order_id=r.order_id AND r.participant=:who
        WHERE c.{scope(role)} ORDER BY latest DESC NULLS LAST,c.order_id DESC
    """),dict(uid=uid,who=who)).mappings()
    items = []
    for room in rows:
        item = dict(room,thread=assignment(room))
        pos = item.pop("driver_position") or {}
        if (pos.get("order") == item["order_id"] and item["stage"] in ("on_route","arrived")
                and datetime.now(timezone.utc).timestamp()-pos.get("at",0)<60):
            item["position"] = pos
        for k in ("driver_id","supplier_id","retailer_id","plan_id"):
            item.pop(k)
        items.append(item)
    return dict(items=items,topic=topic(who))


class ChatAction(BaseModel):
    order: int = Field(gt=0)
    body: str | None = Field(default=None,max_length=600)
    request_id: UUID | None = None
    thread: str | None = None
    photos: bool = False
    typing: bool = False
    read: int = Field(default=0,ge=0,le=2**53-1)


def action(db,role,uid,data,tasks):
    who = f"{role}:{uid}"
    args = dict(oid=data.order,uid=uid,who=who)
    # Lock in the same order as driver assignment changes.
    room = db.execute(text(f"""SELECT c.* FROM delivery_conversations c
        JOIN delivery_plans p ON p.id=c.plan_id
        WHERE c.order_id=:oid AND c.{scope(role)} FOR UPDATE OF p"""),args).mappings().first()
    if not room:
        raise HTTPException(404,"Conversation closed.")
    db.execute(text("SELECT id FROM orders WHERE id=:oid FOR UPDATE"),args)
    room = db.execute(text(f"SELECT * FROM delivery_conversations WHERE order_id=:oid AND {scope(role)}"),
                      args).mappings().first()
    if not room:
        raise HTTPException(404,"Conversation closed.")
    if data.thread and data.thread != assignment(room):
        raise HTTPException(409,"Assignment changed.")
    if data.body is not None:
        sent = db.scalar(text("""SELECT count(*) FROM delivery_messages
            WHERE order_id=:oid AND sender=:who AND sent_at>now()-interval '1 minute'
            AND request_id IS DISTINCT FROM :rid"""),dict(args,rid=data.request_id))
        if sent >= 30:
            raise HTTPException(429,"Too many messages. Try again shortly.")
        if not data.body.strip() or not data.request_id or "\x00" in data.body:
            raise HTTPException(422,"Enter a message.")
        db.execute(text("""INSERT INTO delivery_messages(order_id,sender,body,request_id)
            VALUES(:oid,:who,:body,:rid) ON CONFLICT DO NOTHING"""),
            dict(args,body=data.body.strip(),rid=data.request_id))
    db.execute(text("""INSERT INTO delivery_message_reads(order_id,participant,last_id,typing_until)
        VALUES(:oid,:who,coalesce((SELECT max(id) FROM delivery_messages WHERE order_id=:oid AND id<=:last),0),
        CASE WHEN :typing THEN now()+interval '4 seconds' END)
        ON CONFLICT(order_id,participant) DO UPDATE SET seen=now(),
        last_id=greatest(delivery_message_reads.last_id,excluded.last_id),typing_until=excluded.typing_until"""),
        dict(args,last=data.read,typing=data.typing))
    messages = db.execute(text("""SELECT id,split_part(sender,':',1) AS role,body,event,sent_at
        FROM delivery_messages WHERE order_id=:oid ORDER BY id"""),args).mappings().all()
    presence = db.execute(text("""SELECT split_part(participant,':',1) AS role,
        typing_until>now() AS typing FROM delivery_message_reads WHERE order_id=:oid
        AND participant<>:who AND seen>now()-interval '25 seconds'"""),args).mappings().all()
    db.commit()
    photos = {}
    if data.photos:
        from app.services.adapters.supabase import photo64
        for key in ("driver","retailer","supplier"):
            table = "fleet_drivers" if key == "driver" else "businesses"
            image = db.scalar(text(f"SELECT profile_photo FROM {table} WHERE id=:uid"),dict(uid=room[key+"_id"]))
            if image:
                try:
                    photos[key] = photo64(image)
                except HTTPException:
                    pass
    if data.body or data.typing:
        tasks.add_task(signal,participants(room))
    return dict(messages=messages,presence=presence,photos=photos or None)


@router.get("/delivery/messages")
def business_rooms(session: Database, actor: Verified, response: Response):
    return rooms(session,actor.role,actor.id,response)


@router.post("/delivery/messages")
def business_chat(session: Database,actor: Verified,data:ChatAction,tasks: BackgroundTasks):
    return action(session,actor.role,actor.id,data,tasks)


@router.get("/driver/delivery/messages")
def driver_rooms(session: Database,credentials: Credentials,response:Response):
    return rooms(session,"driver",current_driver(session,credentials).id,response)


@router.post("/driver/delivery/messages")
def driver_chat(session: Database,credentials: Credentials,data:ChatAction,tasks: BackgroundTasks):
    return action(session,"driver",current_driver(session,credentials).id,data,tasks)

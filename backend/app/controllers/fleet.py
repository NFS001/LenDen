"""Supplier-scoped invitations and private licence review."""
from datetime import date, datetime, timedelta, timezone
from secrets import token_urlsafe, token_hex
from typing import Literal
from unicodedata import normalize

from fastapi import APIRouter, Form, HTTPException, Response, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.controllers.verification import Admin
from app.core.auth import Database, Supplier, password_hasher
from app.core.environment import registration_mode
from app.models.core import Business
from app.models.routing import FleetDriver
from app.services.adapters.storage import get_document_storage
from app.services.catalogue import PathID
from app.services.verification import _detect_file_type, hash_secret_code, normalise_phone, send_sms
from app.services.fleet import today
from app.services.profile import thumbnail

router = APIRouter(tags=["Drivers"])


class Invite(BaseModel):
    phone: str = Field(max_length=32)


class Availability(BaseModel):
    available: bool = Field(strict=True)


class Review(BaseModel):
    approve: bool = Field(strict=True)
    reason: str = Field(default="", max_length=250)


@router.post("/supplier/drivers/invite")
def invite_driver(data: Invite, response: Response, session: Database, supplier: Supplier):
    phone = normalise_phone(data.phone)
    now = datetime.now(timezone.utc)
    session.scalar(select(Business).filter_by(id=supplier.id).with_for_update())
    row = session.scalar(select(FleetDriver).filter_by(supplier_id=supplier.id, phone=phone)
                         .order_by(FleetDriver.id.desc()).limit(1).with_for_update())
    if row and row.status == "approved" and row.expires < today():
        row.status = "expired"
    activation = bool(row and row.status in {"approved", "pending"} and not row.password_hash)
    if row and row.status in {"pending", "approved"} and not activation:
        raise HTTPException(409, "This driver has already applied.")
    if row and row.invited_at > now - timedelta(minutes=1):
        raise HTTPException(429, "Wait one minute before inviting again.")
    if not activation and (not row or row.status != "invited"):
        row = FleetDriver(supplier_id=supplier.id, phone=phone, status="invited")
        session.add(row)
    code = token_urlsafe(18)
    row.invite_hash = hash_secret_code("driver-invite", code)
    row.invited_at = now
    row.attempts = 0
    send_sms(phone, f"LenDen driver invitation {code}. Valid for 24 hours. Do not share.")
    session.commit()
    response.headers["Cache-Control"] = "no-store"
    return {"invite": code if registration_mode() == "demo" else None, "activation": activation}


def identifier(value):
    return "".join(str(int(c)) if c.isdecimal() else c
                   for c in normalize("NFKC", value).upper() if c.isalnum())


@router.post("/driver/register", status_code=201)
def register_driver(session: Database, licence_file: UploadFile,
                    invite: str = Form(max_length=64), password: str = Form(min_length=12, max_length=256),
                    name: str = Form(max_length=80), licence: str = Form(max_length=48),
                    expires: date = Form(), plate: str = Form(max_length=48),
                    vehicle: Literal["Mini pickup", "Pickup", "Covered van", "Truck"] = Form(),
                    capacity: int = Form(ge=1, le=100000), profile_photo: UploadFile | None = None):
    code = invite.strip()
    row = session.scalar(select(FleetDriver).filter_by(invite_hash=hash_secret_code("driver-invite", code),
                         status="invited").with_for_update())
    if not row or row.invited_at <= datetime.now(timezone.utc) - timedelta(hours=24):
        raise HTTPException(401, "Invalid or expired driver invitation.")
    owner = session.get(Business, row.supplier_id)
    if not owner.verified or owner.registration_mode != registration_mode():
        raise HTTPException(403, "Supplier approval required.")
    licence, plate = identifier(licence), identifier(plate)
    if expires < today() or len(name.strip()) < 2 or not 4 <= len(licence) <= 48 or not 4 <= len(plate) <= 48:
        raise HTTPException(422, "Check the name, licence, expiry and vehicle plate.")
    data = licence_file.file.read(5 * 1024 * 1024 + 1)
    if len(data) > 5 * 1024 * 1024:
        raise HTTPException(413, "File exceeds the 5 MB limit.")
    ext, mime = _detect_file_type(data)
    if profile_photo:
        from base64 import b64encode
        row.profile_photo = thumbnail(b64encode(profile_photo.file.read(5*1024*1024+1)).decode("ascii"))
    row.document = f"drivers/{token_hex(24)}{ext}"
    row.name, row.licence, row.expires = name.strip(), licence, expires
    row.vehicle, row.capacity, row.plate = vehicle, capacity, plate
    row.status = "pending"
    row.invite_hash = None
    row.password_hash = password_hasher.hash(password)
    storage = get_document_storage()
    key = row.document
    storage.put(key, data, mime)
    try:
        session.commit()
    except Exception:
        storage.delete(key)
        raise
    return {"status": "pending"}


@router.put("/supplier/drivers/{driver_id}/availability")
def availability(driver_id: PathID, data: Availability, session: Database, supplier: Supplier):
    row = session.scalar(select(FleetDriver).filter_by(id=driver_id, supplier_id=supplier.id,
                         status="approved").with_for_update())
    if not row:
        raise HTTPException(404, "Driver not found.")
    row.available = data.available
    session.commit()
    return {"available": row.available}


def pending():
    return select(FleetDriver).join(Business, Business.id == FleetDriver.supplier_id).where(
        Business.registration_mode == registration_mode(), FleetDriver.status == "pending")


@router.get("/admin/drivers")
def applications(session: Database, admin: Admin, response: Response):
    response.headers["Cache-Control"] = "no-store"
    return [dict(id=d.id, name=d.name, phone=d.phone, licence=d.licence, expires=d.expires, plate=d.plate,
                 vehicle=d.vehicle, capacity=d.capacity, supplier=session.get(Business, d.supplier_id).name)
            for d in session.scalars(pending().order_by(FleetDriver.id))]


@router.get("/admin/drivers/{driver_id}/licence")
def licence_download(driver_id: PathID, session: Database, admin: Admin):
    row = session.scalar(pending().where(FleetDriver.id == driver_id))
    if not row:
        raise HTTPException(404, "Application not found.")
    data = get_document_storage().read(row.document)
    ext, mime = _detect_file_type(data)
    return Response(data, media_type=mime, headers={"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
                    "Content-Disposition": f'attachment; filename="driver-{driver_id}{ext}"'})


@router.post("/admin/drivers/{driver_id}/review")
def review_driver(driver_id: PathID, data: Review, session: Database, admin: Admin):
    row = session.scalar(pending().where(FleetDriver.id == driver_id).with_for_update(of=FleetDriver))
    if not row:
        raise HTTPException(404, "Application not found.")
    if data.approve and row.expires < today():
        raise HTTPException(409, "Licence has expired.")
    if not data.approve and not data.reason.strip():
        raise HTTPException(422, "Enter a rejection reason.")
    row.status = "approved" if data.approve else "rejected"
    row.reviewed_by = admin.id
    row.reason = data.reason.strip() or None
    try:
        session.commit()
    except IntegrityError:
        session.rollback()
        raise HTTPException(409, "An approved driver already uses this phone, licence or plate.") from None
    return {"status": row.status}



class Activate(BaseModel):
    invite: str = Field(max_length=64)
    password: str = Field(min_length=12, max_length=256)


@router.post("/driver/activate")
def activate(data: Activate, session: Database):
    row = session.scalar(select(FleetDriver).join(Business, Business.id == FleetDriver.supplier_id).where(
        FleetDriver.invite_hash == hash_secret_code("driver-invite", data.invite.strip()),
        FleetDriver.status.in_(("approved", "pending")), FleetDriver.password_hash.is_(None),
        FleetDriver.invited_at > datetime.now(timezone.utc) - timedelta(hours=24),
        Business.registration_mode == registration_mode(), Business.verified.is_(True)
    ).with_for_update(of=FleetDriver))
    if not row:
        raise HTTPException(401, "Invalid or expired driver invitation.")
    row.password_hash = password_hasher.hash(data.password)
    row.invite_hash = None
    session.commit()
    return {"status": row.status}

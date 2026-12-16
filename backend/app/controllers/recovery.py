"""One-time recovery, bound to the account and its current session version."""
import secrets
import hmac
import os
import time
from typing import Annotated
from fastapi import APIRouter, Depends, HTTPException, BackgroundTasks
from sqlalchemy import select
from pydantic import BaseModel, Field
import httpx

from app.core.auth import Database, current_account, password_hasher, token_secret
from app.core.environment import registration_mode
from app.models.core import Business
from app.models.routing import FleetDriver
from app.controllers.delivery import current_driver, Credentials, driver_accounts
from app.services.verification import normalise_phone

router = APIRouter(tags=["Account recovery"])


class Identity(BaseModel):
    driver: bool = False
    identifier: str = Field(min_length=3, max_length=254)


class Reset(Identity):
    code: str = Field(min_length=6, max_length=80)
    password: str = Field(min_length=12, max_length=128)


def find(session, data):
    if data.driver:
        try:
            phone = normalise_phone(data.identifier)
        except (ValueError, HTTPException):
            return None
        query = driver_accounts().where(FleetDriver.phone == phone).with_for_update(of=FleetDriver)
    else:
        query = select(Business).where(Business.email==data.identifier.strip().lower(),
                    (Business.registration_mode==registration_mode()) | (Business.role=="admin"),
                    Business.suspended.is_(False)).with_for_update()
    rows = session.scalars(query.limit(2)).all()
    return rows[0] if len(rows)==1 else None


def digest(account, code):
    msg = f"{account.__tablename__}:{account.id}:{account.session_version}:{code.strip()}"
    return hmac.digest(token_secret().encode(), msg.encode(), "sha256").hex()


def backup(session, account):
    key = secrets.token_urlsafe(24)
    account.recovery = {"key":digest(account,key)}
    session.commit()
    return {"key":key}


@router.post("/account/recovery-key")
def key(session: Database, account: Annotated[Business,Depends(current_account)]):
    return backup(session,session.get(Business,account.id,with_for_update=True, populate_existing=True))


@router.post("/driver/recovery-key")
def driver_key(session: Database, credentials: Credentials):
    driver = current_driver(session,credentials)
    return backup(session,session.get(FleetDriver,driver.id,with_for_update=True, populate_existing=True))


def deliver(url, destination, code):
    with httpx.Client(timeout=8) as client:
        try:
            client.post(url, headers={"Authorization":"Bearer "+os.environ["RECOVERY_TOKEN"]},
                        json={"to":destination, "code":code, "expires_in":600}).raise_for_status()
        except httpx.HTTPError:
            import logging
            logging.getLogger(__name__).warning("Recovery delivery failed")


@router.post("/auth/recovery")
def request_code(data: Identity, session: Database, tasks: BackgroundTasks):
    url = os.getenv("RECOVERY_SMS_URL" if data.driver else "RECOVERY_EMAIL_URL","")
    if not url.startswith("https://") or not os.getenv("RECOVERY_TOKEN"):
        return {"configured":False}
    account = find(session,data)
    if account:
        state = dict(account.recovery or {})
        now = int(time.time())
        if now >= state.get("next",0):
            code = f"{secrets.randbelow(100000000):08d}"
            state.update(code=digest(account,code), expires=now+600, next=now+60, attempts=0)
            account.recovery = state
            tasks.add_task(deliver,url,account.phone if data.driver else account.email,code)
            session.commit()
    return {"configured":True}


@router.post("/auth/reset-password")
def reset(data: Reset, session: Database):
    account = find(session,data)
    if account:
        state = dict(account.recovery or {})
        candidate = digest(account,data.code)
        backup_ok = hmac.compare_digest(state.get("key",""),candidate)
        pending = state.get("expires",0)>time.time() and state.get("attempts",0)<5
        if backup_ok or (pending and hmac.compare_digest(state.get("code",""),candidate)):
            account.password_hash = password_hasher.hash(data.password)
            if data.driver:
                account.locked_until=None
                account.attempts=0
            account.session_version += 1
            account.recovery = None
            session.commit()
            return {"reset":True}
        if pending:
            account.recovery = dict(state,attempts=state.get("attempts",0)+1)
            session.commit()
    raise HTTPException(400,"Invalid or expired recovery code.")

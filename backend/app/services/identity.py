from datetime import datetime, timedelta, timezone
import os
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import delete, func, select

from app.core.environment import registration_mode
from app.models.core import Business
from app.models.verification import IdentityReceipt


def require_identity(business):
    if business.registration_mode != registration_mode() or not business.identity_passed:
        raise HTTPException(409, "A successful live identity check is required.")


def expire_receipts(session):
    session.execute(delete(IdentityReceipt).where(IdentityReceipt.expires_at <= func.now()))


def record_demo_attempt(session, applicant, outcome):
    if registration_mode() != "demo" or applicant.registration_mode != "demo":
        raise HTTPException(404, "Demo verification is unavailable.")
    business = session.scalar(select(Business).filter_by(id=applicant.id).with_for_update().execution_options(populate_existing=True))
    if business.identity_passed or business.verification_status != "pending":
        raise HTTPException(409, "This application does not need another identity check.")
    ttl = int(os.environ.get("IDENTITY_RECEIPT_TTL_SECONDS", "86400"))
    if ttl <= 0:
        raise RuntimeError("The receipt retention period must be positive.")
    now = datetime.now(timezone.utc)
    reference = f"demo-{uuid4().hex}"
    session.add(IdentityReceipt(
        business_id=business.id, mode="demo", outcome=outcome, reference=reference,
        created_at=now, expires_at=now + timedelta(seconds=ttl),
    ))
    business.identity_passed = outcome == "success"
    session.commit()
    return {"label": "Demo verification", "mode": "demo", "outcome": outcome, "reference": reference, "created_at": now}

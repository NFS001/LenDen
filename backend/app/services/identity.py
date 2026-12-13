"""Identity verification attempt lifecycle, production e-KYC session/callback, and receipt expiry."""

from datetime import datetime, timedelta, timezone
import os
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import delete, func, select

from app.core.environment import registration_mode
from app.models.core import Business
from app.models.verification import IdentityReceipt, VerificationReview
from app.services.adapters.identity_provider import get_identity_provider

DEFAULT_DEMO_RECEIPT_TTL_SECONDS = 86_400
DEFAULT_PRODUCTION_RECEIPT_TTL_SECONDS = 7_776_000  # 90 days


def default_receipt_ttl_seconds(mode: str) -> int:
    raw = os.environ.get("IDENTITY_RECEIPT_TTL_SECONDS", "").strip()
    if raw:
        ttl = int(raw)
    else:
        ttl = DEFAULT_PRODUCTION_RECEIPT_TTL_SECONDS if mode == "production" else DEFAULT_DEMO_RECEIPT_TTL_SECONDS
    if ttl <= 0:
        raise RuntimeError("The receipt retention period must be positive.")
    return ttl


def mismatch_assistance_threshold() -> int:
    raw = os.environ.get("IDENTITY_MISMATCH_ASSISTANCE_THRESHOLD", "3").strip()
    threshold = int(raw)
    return max(1, threshold)


def require_identity(business: Business) -> None:
    if business.registration_mode != registration_mode() or not business.identity_passed:
        raise HTTPException(409, "A successful live identity check is required.")


def expire_receipts(session) -> None:
    session.execute(delete(IdentityReceipt).where(IdentityReceipt.expires_at <= func.now()))


def _record_attempt(
    session,
    business: Business,
    *,
    mode: str,
    outcome: str,
    reference: str,
    subject_hash: str | None = None,
    reason: str | None = None,
) -> IdentityReceipt:
    existing = session.scalar(select(IdentityReceipt).where(IdentityReceipt.reference == reference))
    if existing is not None:
        return existing

    ttl = default_receipt_ttl_seconds(mode)
    now = datetime.now(timezone.utc)
    receipt = IdentityReceipt(
        business_id=business.id,
        mode=mode,
        outcome=outcome,
        reference=reference,
        reason=reason,
        created_at=now,
        expires_at=now + timedelta(seconds=ttl),
    )
    session.add(receipt)
    if outcome == "success":
        if business.assistance_requested and business.verification_status == "needs_review":
            business.verification_status = "pending"
            business.verification_reason = None
        business.identity_passed = True
        business.assistance_requested = False
        if subject_hash:
            business.nid_subject_hash = subject_hash
    elif outcome == "face_mismatch":
        business.identity_mismatch_count += 1
    session.flush()
    return receipt


def record_demo_attempt(session, applicant: Business, outcome: str) -> dict:
    if registration_mode() != "demo" or applicant.registration_mode != "demo":
        raise HTTPException(404, "Demo verification is unavailable.")
    business = session.scalar(
        select(Business)
        .filter_by(id=applicant.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if business.permanently_rejected:
        raise HTTPException(403, "This application has been permanently rejected.")
    if business.identity_passed or (
        business.verification_status not in ("pending", "rejected") and not business.assistance_requested
    ):
        raise HTTPException(409, "This application does not need another identity check.")

    reason = {
        "face_mismatch": "Simulated face mismatch.",
        "provider_unavailable": "Simulated identity provider outage.",
    }.get(outcome)
    subject_hash = f"demo-subject-{business.id}" if outcome == "success" else None
    receipt = _record_attempt(
        session,
        business,
        mode="demo",
        outcome=outcome,
        reference=f"demo-{uuid4().hex}",
        subject_hash=subject_hash,
        reason=reason,
    )
    session.commit()
    return {
        "label": "Demo verification",
        "mode": "demo",
        "outcome": receipt.outcome,
        "reference": receipt.reference,
        "reason": receipt.reason,
        "created_at": receipt.created_at,
    }


def start_production_session(session, applicant: Business, callback_url: str):
    if registration_mode() != "production" or applicant.registration_mode != "production":
        raise HTTPException(404, "Production e-KYC session is only available in production mode.")
    applicant = session.scalar(select(Business).where(Business.id == applicant.id)
                               .with_for_update().execution_options(populate_existing=True))
    if applicant.permanently_rejected:
        raise HTTPException(403, "This application has been permanently rejected.")
    if applicant.identity_passed or (applicant.verification_status not in ("pending", "rejected") and not applicant.assistance_requested):
        raise HTTPException(409, "This application does not need another identity check.")
    created = get_identity_provider().create_session(applicant.id, callback_url)
    applicant.ekyc_session_id = created.session_id
    applicant.ekyc_expires_at = created.expires_at
    session.commit()
    return created


def process_identity_callback(session, raw_body: bytes, signature: str | None) -> IdentityReceipt:
    if registration_mode() != "production":
        raise HTTPException(404, "Production e-KYC callback is unavailable in demo mode.")
    result = get_identity_provider().verify_callback(raw_body, signature)
    business = session.scalar(
        select(Business)
        .filter_by(id=result.business_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if business is None or business.role == "admin" or business.registration_mode != "production":
        raise HTTPException(404, "Applicant business not found.")
    if business.permanently_rejected:
        raise HTTPException(403, "This application has been permanently rejected.")

    existing = session.scalar(select(IdentityReceipt).where(IdentityReceipt.reference == result.reference))
    if existing is not None:
        if existing.business_id != business.id or existing.outcome != result.outcome:
            raise HTTPException(409, "Identity receipt conflicts with an earlier result.")
        return existing
    if (business.identity_passed or business.ekyc_session_id != result.session_id
            or not business.ekyc_expires_at or business.ekyc_expires_at <= datetime.now(timezone.utc)):
        raise HTTPException(409, "Start a fresh identity verification session.")
    business.ekyc_session_id = None
    business.ekyc_expires_at = None
    receipt = _record_attempt(
        session,
        business,
        mode="production",
        outcome=result.outcome,
        reference=result.reference,
        subject_hash=result.subject_hash,
        reason=result.reason,
    )
    session.commit()
    return receipt


def request_mismatch_assistance(session, applicant: Business) -> Business:
    business = session.scalar(
        select(Business)
        .filter_by(id=applicant.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if business.permanently_rejected:
        raise HTTPException(403, "This application has been permanently rejected.")
    if business.identity_passed:
        raise HTTPException(409, "Live identity verification has already passed.")
    if business.verification_status not in ("pending", "rejected", "needs_review"):
        raise HTTPException(409, "Cannot request assistance in the current status.")
    threshold = mismatch_assistance_threshold()
    if business.identity_mismatch_count < threshold:
        raise HTTPException(
            409,
            f"Complete at least {threshold} live identity attempts before requesting admin assistance.",
        )

    business.assistance_requested = True
    if business.verification_status != "needs_review":
        business.verification_status = "needs_review"
        business.verified = False
        note = "Applicant requested admin assistance after repeated identity mismatches."
        business.verification_reason = note
        session.add(
            VerificationReview(
                business_id=business.id,
                reviewer_id=None,
                decision="needs_review",
                automatic=True,
                reason=note,
            )
        )
    session.flush()
    return business

"""Service layer for business verification: phone OTP, document storage,
automatic checks, and status transitions.

Note: Automatic checks perform offline format and duplicate validation only,
because a live government-registry lookup is not available in this environment.
"""

from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import os
from pathlib import Path, PurePosixPath, PureWindowsPath
import re
import secrets
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import func, select

from app.core.auth import token_secret
from app.core.environment import registration_mode
from app.services.identity import require_identity
from app.services.licence import read_licence
from app.models.core import Business
from app.models.verification import PhoneOtp, VerificationDocument, VerificationReview

REQUIRED_DOCS = {
    "retailer": ["trade_license"],
    "supplier": ["trade_license", "tin_certificate"],
}
ALLOWED_DOC_TYPES = ("trade_license", "tin_certificate", "shop_photo", "other")
ALLOWED_STATUSES = ("pending", "needs_review", "approved", "rejected")
MAX_FILE_BYTES = 5 * 1024 * 1024
MAX_DOCS_PER_BUSINESS = 8
OTP_TTL_SECONDS = 300
OTP_COOLDOWN_SECONDS = 60
OTP_MAX_ATTEMPTS = 5
OTP_MAX_PER_HOUR = 5

PHONE_RE = re.compile(r"^(?:\+?88)?(01[3-9]\d{8})$")
TRADE_LICENSE_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9/\-. ]{4,39}$")
TIN_RE = re.compile(r"^\d{12}$")


def upload_dir() -> Path:
    return Path(os.environ.get("UPLOAD_DIR", "uploads"))


def normalise_phone(raw: str) -> str:
    cleaned = re.sub(r"[\s\-()]+", "", raw.strip())
    match = PHONE_RE.fullmatch(cleaned)
    if not match:
        raise HTTPException(422, "Enter a valid Bangladeshi mobile number.")
    return "+88" + match.group(1)


def send_sms(phone: str, message: str) -> None:
    if registration_mode() != "demo":
        raise HTTPException(503, "SMS verification provider is unavailable. Resume registration later.")


def issue_otp(session, business: Business) -> str | None:
    if business.phone_verified:
        raise HTTPException(409, "Phone number is already verified.")
    if not business.phone:
        raise HTTPException(409, "No phone number is registered for this account.")

    now = datetime.now(timezone.utc)
    latest = session.scalar(
        select(PhoneOtp)
        .where(PhoneOtp.business_id == business.id)
        .order_by(PhoneOtp.created_at.desc(), PhoneOtp.id.desc())
        .limit(1)
    )
    if latest is not None and (now - latest.created_at).total_seconds() < OTP_COOLDOWN_SECONDS:
        raise HTTPException(429, "Please wait before requesting another verification code.")

    recent_count = session.scalar(
        select(func.count())
        .select_from(PhoneOtp)
        .where(
            PhoneOtp.business_id == business.id,
            PhoneOtp.created_at >= now - timedelta(hours=1),
        )
    )
    if recent_count >= OTP_MAX_PER_HOUR:
        raise HTTPException(429, "Hourly OTP limit reached. Try again later.")

    code = f"{secrets.randbelow(10**6):06d}"
    code_hash = hmac.new(
        token_secret().encode(),
        f"{business.id}:{code}".encode(),
        "sha256",
    ).hexdigest()
    otp = PhoneOtp(
        business_id=business.id,
        code_hash=code_hash,
        expires_at=now + timedelta(seconds=OTP_TTL_SECONDS),
    )
    session.add(otp)
    session.flush()
    send_sms(business.phone, f"Your LenDen verification code is {code}.")
    if registration_mode() == "demo":
        return code
    return None


def check_otp(session, business: Business, code: str) -> None:
    now = datetime.now(timezone.utc)
    otp = session.scalar(
        select(PhoneOtp)
        .where(PhoneOtp.business_id == business.id, PhoneOtp.consumed.is_(False))
        .order_by(PhoneOtp.id.desc())
        .limit(1)
        .with_for_update()
    )
    if otp is None or otp.expires_at <= now:
        raise HTTPException(400, "Request a new code.")
    if otp.attempts >= OTP_MAX_ATTEMPTS:
        raise HTTPException(429, "Too many attempts. Request a new code.")

    otp.attempts += 1
    session.flush()

    expected = hmac.new(
        token_secret().encode(),
        f"{business.id}:{code}".encode(),
        "sha256",
    ).hexdigest()
    if not hmac.compare_digest(otp.code_hash, expected):
        raise HTTPException(400, "Incorrect code.")

    otp.consumed = True
    business.phone_verified = True
    session.flush()


def _detect_file_type(data: bytes) -> tuple[str, str]:
    if data.startswith(b"%PDF-"):
        return ".pdf", "application/pdf"
    if data.startswith(b"\xff\xd8\xff"):
        return ".jpg", "image/jpeg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return ".png", "image/png"
    raise HTTPException(415, "Unsupported file type. Upload a PDF, JPEG, or PNG.")


def _sanitise_filename(raw_name: str | None, ext: str) -> str:
    name = PureWindowsPath(PurePosixPath(raw_name or "").name).name
    name = re.sub(r"[\x00-\x1f\x7f]+", "", name).strip()
    if not name:
        return f"document{ext}"
    return name[:200]


def save_document(session, business: Business, doc_type: str, upload) -> VerificationDocument:
    if doc_type not in ALLOWED_DOC_TYPES:
        raise HTTPException(422, "Invalid document type.")
    if business.verification_status not in ("pending", "rejected"):
        raise HTTPException(409, "Documents cannot be uploaded in the current verification status.")

    doc_count = session.scalar(
        select(func.count())
        .select_from(VerificationDocument)
        .where(VerificationDocument.business_id == business.id)
    )
    if doc_count >= MAX_DOCS_PER_BUSINESS:
        raise HTTPException(409, f"Maximum of {MAX_DOCS_PER_BUSINESS} documents allowed.")

    chunks: list[bytes] = []
    total = 0
    while True:
        chunk = upload.file.read(65536)
        if not chunk:
            break
        total += len(chunk)
        if total > MAX_FILE_BYTES:
            raise HTTPException(413, "File exceeds the 5 MB limit.")
        chunks.append(chunk)
    if total == 0:
        raise HTTPException(422, "Uploaded file is empty.")

    data = b"".join(chunks)
    ext, content_type = _detect_file_type(data)
    stored_name = f"{uuid4().hex}{ext}"
    original_name = _sanitise_filename(getattr(upload, "filename", None), ext)
    digest = hashlib.sha256(data).hexdigest()

    dest_dir = upload_dir() / str(business.id)
    dest_dir.mkdir(parents=True, exist_ok=True)
    dest_path = dest_dir / stored_name
    dest_path.write_bytes(data)

    doc = VerificationDocument(
        business_id=business.id,
        doc_type=doc_type,
        original_name=original_name,
        stored_name=stored_name,
        content_type=content_type,
        size_bytes=total,
        sha256=digest,
        licence_read=read_licence(dest_path, business.trade_license_no or "") if doc_type == "trade_license" else None,
    )
    if business.correction_document == doc_type:
        business.correction_document = None
    session.add(doc)
    try:
        session.flush()
    except Exception:
        dest_path.unlink(missing_ok=True)
        raise
    return doc


def missing_documents(business: Business, documents: list[VerificationDocument]) -> list[str]:
    required = REQUIRED_DOCS.get(business.role, [])
    present = {doc.doc_type for doc in documents}
    return [doc_type for doc_type in required if doc_type not in present]


def _has_two_letters(value: str | None) -> bool:
    return sum(ch.isalpha() for ch in (value or "")) >= 2


def run_checks(session, business: Business, documents: list[VerificationDocument]) -> list[str]:
    reasons: list[str] = []
    if not business.phone_verified:
        reasons.append("Phone number is not verified.")

    missing = missing_documents(business, documents)
    if missing:
        reasons.append(f"Missing required documents: {', '.join(missing)}.")

    license_no = (business.trade_license_no or "").strip()
    if not TRADE_LICENSE_RE.fullmatch(license_no):
        reasons.append("Trade licence number format is invalid.")

    tin = business.tin.strip() if business.tin else None
    if business.role == "supplier":
        if not tin or not TIN_RE.fullmatch(tin):
            reasons.append("Supplier TIN must be a 12-digit number.")
    elif tin and not TIN_RE.fullmatch(tin):
        reasons.append("TIN must be a 12-digit number.")

    if license_no:
        dup_license = session.scalar(
            select(Business.id).where(
                Business.id != business.id,
                Business.registration_mode == business.registration_mode,
                func.lower(Business.trade_license_no) == license_no.lower(),
            ).limit(1)
        )
        if dup_license is not None:
            reasons.append("Trade licence number is already used by another business.")

    if tin:
        dup_tin = session.scalar(
            select(Business.id).where(
                Business.id != business.id,
                Business.registration_mode == business.registration_mode,
                Business.tin == tin,
            ).limit(1)
        )
        if dup_tin is not None:
            reasons.append("TIN is already used by another business.")

    if not _has_two_letters(business.name):
        reasons.append("Business name must contain at least 2 letters.")
    if not _has_two_letters(business.owner_name):
        reasons.append("Owner name must contain at least 2 letters.")

    return reasons


def set_status(
    session,
    business: Business,
    status: str,
    reason: str | None = None,
    reviewer_id: int | None = None,
    automatic: bool = False,
) -> None:
    business.verification_status = status
    business.verified = status == "approved"
    business.verification_reason = reason
    session.add(
        VerificationReview(
            business_id=business.id,
            reviewer_id=reviewer_id,
            decision=status,
            automatic=automatic,
            reason=reason,
        )
    )


def submit(session, business: Business) -> tuple[str, list[str]]:
    if business.verification_status not in ("pending", "rejected"):
        raise HTTPException(409, "Verification cannot be submitted in the current status.")

    docs = list(
        session.scalars(
            select(VerificationDocument)
            .where(VerificationDocument.business_id == business.id)
            .order_by(VerificationDocument.id)
        )
    )
    missing = missing_documents(business, docs)
    if not business.phone_verified or missing:
        parts = []
        if not business.phone_verified:
            parts.append("verify your phone number")
        if missing:
            parts.append(f"upload required documents ({', '.join(missing)})")
        raise HTTPException(
            409,
            detail={
                "message": f"Cannot submit verification: please {' and '.join(parts)}.",
                "phone_verified": business.phone_verified,
                "missing": missing,
            },
        )

    require_identity(business)
    if business.correction_document:
        raise HTTPException(409, f"Supply the corrected {business.correction_document} document.")
    session.execute(select(func.pg_advisory_xact_lock(func.hashtext((business.trade_license_no or "").casefold()))))
    reasons = run_checks(session, business, docs)
    if registration_mode() != "demo":
        reasons.append("Confirm the trade licence with its issuer.")
    if not reasons:
        set_status(session, business, "approved", "All automatic checks passed.", automatic=True)
        return "approved", []

    set_status(session, business, "needs_review", "; ".join(reasons)[:400], automatic=True)
    return "needs_review", reasons

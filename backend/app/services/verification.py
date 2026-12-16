"""Service layer for business verification: phone OTP, document storage,
automatic checks, staff linking/confirmation, corrections, and status transitions.
"""

from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import re
import secrets
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import func, select

from app.core.auth import token_secret
from app.core.environment import registration_mode
from app.models.core import Business
from app.models.verification import PhoneOtp, VerificationDocument, VerificationReview
from app.services.adapters.issuer_lookup import IssuerRecord, get_licence_issuer_adapter
from app.services.adapters.sms_gateway import get_sms_gateway
from app.services.adapters.storage import get_document_storage
from app.services.identity import require_identity
from app.services.licence import analyze_licence_bytes

REQUIRED_DOCS = {
    "retailer": ["trade_license"],
    "supplier": ["trade_license", "tin_certificate"],
}
ALLOWED_DOC_TYPES = ("trade_license", "tin_certificate", "authorization", "shop_photo", "other")
ALLOWED_STATUSES = ("pending", "needs_review", "approved", "rejected")
MAX_FILE_BYTES = 5 * 1024 * 1024
MAX_DOCS_PER_BUSINESS = 8
OTP_TTL_SECONDS = 300
OTP_COOLDOWN_SECONDS = 60
OTP_MAX_ATTEMPTS = 5
OTP_MAX_PER_HOUR = 5
STAFF_INVITE_TTL_DAYS = 7

PHONE_RE = re.compile(r"^(?:\+?88)?(01[3-9]\d{8})$")
TRADE_LICENSE_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9/\-. ]{4,39}$")
TIN_RE = re.compile(r"^\d{12}$")


def hash_secret_code(scope: str, value: str) -> str:
    return hmac.new(token_secret().encode(), f"{scope}:{value}".encode(), "sha256").hexdigest()


def normalise_phone(raw: str) -> str:
    cleaned = re.sub(r"[\s\-()]+", "", raw.strip())
    match = PHONE_RE.fullmatch(cleaned)
    if not match:
        raise HTTPException(422, "Enter a valid Bangladeshi mobile number.")
    return "+88" + match.group(1)


def send_sms(phone: str, message: str) -> None:
    get_sms_gateway(registration_mode()).send(phone, message)


def issue_otp(session, business: Business) -> str | None:
    if business.permanently_rejected:
        raise HTTPException(403, "This application has been permanently rejected.")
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
    otp = PhoneOtp(
        business_id=business.id,
        code_hash=hash_secret_code(f"otp:{business.id}", code),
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

    expected = hash_secret_code(f"otp:{business.id}", code)
    if not hmac.compare_digest(otp.code_hash, expected):
        raise HTTPException(400, "Incorrect code.")

    otp.consumed = True
    business.phone_verified = True
    _clear_correction_target(business, "field:phone")
    session.flush()


def issue_staff_invite(session, proprietor: Business) -> tuple[str, datetime]:
    code = f"LND-{secrets.token_hex(4).upper()}"
    expires_at = datetime.now(timezone.utc) + timedelta(days=STAFF_INVITE_TTL_DAYS)
    proprietor.staff_invite_code_hash = hash_secret_code("staff-invite", code)
    proprietor.staff_invite_expires_at = expires_at
    session.flush()
    return code, expires_at


def issue_staff_confirmation_otp(session, staff: Business, owner: Business) -> str | None:
    if not owner.phone or not owner.phone_verified:
        raise HTTPException(409, "Proprietor does not have a verified phone number.")
    code = f"{secrets.randbelow(10**6):06d}"
    expires_at = datetime.now(timezone.utc) + timedelta(seconds=OTP_TTL_SECONDS)
    staff.staff_confirmation_code_hash = hash_secret_code(f"staff-confirm:{staff.id}", code)
    staff.staff_confirmation_expires_at = expires_at
    session.flush()
    send_sms(
        owner.phone,
        f"LenDen staff confirmation code for {staff.owner_name or staff.email}: {code}.",
    )
    if registration_mode() == "demo":
        return code
    return None


def verify_staff_confirmation_otp(session, staff: Business, code: str) -> None:
    now = datetime.now(timezone.utc)
    if (
        not staff.staff_confirmation_code_hash
        or not staff.staff_confirmation_expires_at
        or staff.staff_confirmation_expires_at <= now
    ):
        raise HTTPException(400, "Request a new staff confirmation code.")
    expected = hash_secret_code(f"staff-confirm:{staff.id}", code)
    if not hmac.compare_digest(staff.staff_confirmation_code_hash, expected):
        raise HTTPException(400, "Incorrect confirmation code.")
    staff.staff_active = True
    staff.staff_confirmation_code_hash = None
    staff.staff_confirmation_expires_at = None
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
    name = re.split(r"[\\/]", raw_name or "")[-1]
    name = re.sub(r"[\x00-\x1f\x7f]+", "", name).strip()
    if not name:
        return f"document{ext}"
    return name[:200]


def _clear_correction_target(business: Business, target: str) -> None:
    if business.correction_document == target:
        business.correction_document = None
    items = list(business.correction_items or [])
    if items:
        remaining = [item for item in items if item.get("target") != target]
        business.correction_items = remaining or None
        if business.correction_document is None:
            doc_targets = [i["target"] for i in remaining if not str(i.get("target", "")).startswith("field:")]
            business.correction_document = doc_targets[0] if doc_targets else None


def document_storage_key(doc: VerificationDocument) -> str:
    return doc.storage_key or f"{doc.business_id}/{doc.stored_name}"


def save_document(
    session,
    business: Business,
    doc_type: str,
    upload,
    *,
    allow_verified_renewal: bool = False,
) -> VerificationDocument:
    if doc_type not in ALLOWED_DOC_TYPES:
        raise HTTPException(422, "Invalid document type.")
    if business.permanently_rejected:
        raise HTTPException(403, "This application has been permanently rejected.")
    if not allow_verified_renewal and business.verification_status not in ("pending", "rejected"):
        raise HTTPException(409, "Documents cannot be uploaded in the current verification status.")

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
    storage_key = f"{business.id}/{stored_name}"
    original_name = _sanitise_filename(getattr(upload, "filename", None), ext)
    digest = hashlib.sha256(data).hexdigest()

    storage = get_document_storage()
    superseded_keys: list[str] = []
    is_correction = (
        business.correction_document == doc_type
        or any(item.get("target") == doc_type for item in (business.correction_items or []))
    )
    if is_correction:
        old_docs = list(
            session.scalars(
                select(VerificationDocument).where(
                    VerificationDocument.business_id == business.id,
                    VerificationDocument.doc_type == doc_type,
                )
            )
        )
        for old_doc in old_docs:
            superseded_keys.append(document_storage_key(old_doc))
            session.delete(old_doc)
        session.flush()

    doc_count = session.scalar(
        select(func.count())
        .select_from(VerificationDocument)
        .where(VerificationDocument.business_id == business.id)
    )
    if doc_count >= MAX_DOCS_PER_BUSINESS:
        raise HTTPException(409, f"Maximum of {MAX_DOCS_PER_BUSINESS} documents allowed.")

    ocr = analyze_licence_bytes(data, ext, business.trade_license_no or "") if doc_type == "trade_license" else None
    storage.put(storage_key, data, content_type)

    doc = VerificationDocument(
        business_id=business.id,
        doc_type=doc_type,
        original_name=original_name,
        stored_name=stored_name,
        storage_key=storage_key,
        content_type=content_type,
        size_bytes=total,
        sha256=digest,
        licence_read=ocr.status if ocr else None,
        extracted_fields=ocr.fields if ocr else None,
    )
    _clear_correction_target(business, doc_type)
    session.add(doc)
    try:
        session.flush()
    except Exception:
        storage.delete(storage_key)
        raise

    for old_key in superseded_keys:
        storage.delete(old_key)
    return doc


def required_documents_for(business: Business) -> list[str]:
    if business.represents_id is not None:
        return ["authorization"]
    return list(REQUIRED_DOCS.get(business.role, []))


def missing_documents(business: Business, documents: list[VerificationDocument]) -> list[str]:
    required = required_documents_for(business)
    present = {doc.doc_type for doc in documents}
    return [doc_type for doc_type in required if doc_type not in present]


def _has_two_letters(value: str | None) -> bool:
    return sum(ch.isalpha() for ch in (value or "")) >= 2


def nid_match_counts(session, business: Business) -> tuple[int, int]:
    if not business.nid_subject_hash:
        return 0, 0
    rows = session.execute(
        select(Business.verification_status, Business.permanently_rejected).where(
            Business.id != business.id,
            Business.registration_mode == business.registration_mode,
            Business.nid_subject_hash == business.nid_subject_hash,
        )
    ).all()
    repeat_count = len(rows)
    rejected_count = sum(1 for status, perm in rows if perm or status == "rejected")
    return repeat_count, rejected_count


def run_checks(
    session, business: Business, documents: list[VerificationDocument]
) -> tuple[list[str], IssuerRecord | None]:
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

    if business.represents_id is None and license_no:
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
        tin_query = select(Business.id).where(
            Business.id != business.id,
            Business.registration_mode == business.registration_mode,
            Business.tin == tin,
        )
        if business.represents_id is not None:
            tin_query = tin_query.where(Business.id != business.represents_id)
        if session.scalar(tin_query.limit(1)) is not None:
            reasons.append("TIN is already used by another business.")

    if not _has_two_letters(business.name):
        reasons.append("Business name must contain at least 2 letters.")
    if not _has_two_letters(business.owner_name):
        reasons.append("Owner name must contain at least 2 letters.")

    repeat_nid, rejected_nid = nid_match_counts(session, business)
    if rejected_nid > 0:
        reasons.append("Identity matches a previously rejected application.")
    elif repeat_nid > 0:
        reasons.append("Identity matches another LenDen business account and requires review.")

    if business.represents_id is not None:
        owner = session.get(Business, business.represents_id)
        if owner is None or not owner.verified:
            reasons.append("Represented business must be verified.")
        if not business.staff_active:
            reasons.append("Awaiting proprietor confirmation.")
        else:
            reasons.append("Representative authorization requires administrator review.")

    issuer_record: IssuerRecord | None = None
    if business.represents_id is None:
        tl_docs = [doc for doc in documents if doc.doc_type == "trade_license"]
        latest_tl = tl_docs[-1] if tl_docs else None
        if latest_tl is None or latest_tl.licence_read != "submitted_number_found":
            reasons.append("Trade licence OCR did not confirm the submitted licence number.")
        elif latest_tl.extracted_fields and latest_tl.extracted_fields.get("expired") is True:
            reasons.append("Trade licence appears expired according to OCR.")

        if registration_mode() == "demo":
            return reasons, None
        issuer_record = get_licence_issuer_adapter().lookup(license_no, business.area)
        if issuer_record is None:
            reasons.append("Confirm the trade licence with its issuer.")
        elif not issuer_record.confirmed:
            reasons.append(f"Issuer check did not confirm the licence ({issuer_record.summary}).")

    return reasons, issuer_record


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
    if business.permanently_rejected:
        raise HTTPException(403, "This application has been permanently rejected.")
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
    # Missing licences can be referred for help, never approved without evidence.
    if business.phone_verified:
        missing = [kind for kind in missing if kind != "trade_license"]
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
    pending_corrections = list(business.correction_items or [])
    if business.correction_document or pending_corrections:
        first = business.correction_document or pending_corrections[0]["target"]
        raise HTTPException(409, f"Supply the corrected {first} evidence or update.")

    session.execute(select(func.pg_advisory_xact_lock(func.hashtext((business.trade_license_no or "").casefold()))))
    reasons, _ = run_checks(session, business, docs)
    if business.represents_id is None:
        reasons.append("An administrator must verify the trade licence.")
    set_status(session, business, "needs_review", "; ".join(reasons)[:400], automatic=True)
    return "needs_review", reasons

from datetime import datetime, timezone
import hmac
import secrets
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Form, Header, HTTPException, Path, Query, Request, Response, UploadFile
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError

from app.services.neighbourhoods import canonical
from app.core.auth import Account, Database, password_hasher
from app.core.environment import registration_mode
from app.services.profile import thumbnail
from app.models.core import Business
from app.models.verification import IdentityReceipt, VerificationDocument, VerificationReview
from app.services.adapters.storage import get_document_storage
from app.services.identity import (
    mismatch_assistance_threshold,
    process_identity_callback,
    record_demo_attempt,
    request_mismatch_assistance,
    require_identity,
    start_production_session,
)
from app.services.licence import analyze_licence_bytes
from app.services.verification import (
    ALLOWED_DOC_TYPES,
    OTP_TTL_SECONDS,
    check_otp,
    document_storage_key,
    hash_secret_code,
    issue_otp,
    issue_staff_confirmation_otp,
    issue_staff_invite,
    missing_documents,
    nid_match_counts,
    normalise_phone,
    required_documents_for,
    save_document,
    send_sms,
    set_status,
    submit,
    verify_staff_confirmation_otp,
    _clear_correction_target,
)
from app.views.verification import (
    AdminDetail,
    AdminQueueItem,
    BusinessIdentityUpdate,
    Decision,
    DocumentOut,
    IdentitySessionOut,
    OtpSent,
    OtpVerify,
    ProfileEdit,
    Register,
    RegisterOut,
    RenewalDecision,
    ReviewOut,
    SubmitOut,
    VerificationStatus,
)

PathID = Annotated[int, Path(gt=0, le=2_147_483_647)]


def admin(account: Account) -> Business:
    if account.role != "admin":
        raise HTTPException(403, "An administrator account is required.")
    return account


def applicant(account: Account) -> Business:
    if account.role not in {"retailer", "supplier"}:
        raise HTTPException(403, "A retailer or supplier account is required.")
    return account


Admin = Annotated[Business, Depends(admin)]
Applicant = Annotated[Business, Depends(applicant)]

registration_router = APIRouter(prefix="/auth", tags=["Authentication"])
verification_router = APIRouter(prefix="/verification", tags=["Verification"])
admin_router = APIRouter(prefix="/admin/verification", tags=["Admin Verification"])


def recent_receipts(session, business):
    return session.scalars(
        select(IdentityReceipt)
        .where(IdentityReceipt.business_id == business.id, IdentityReceipt.expires_at > func.now())
        .order_by(IdentityReceipt.id.desc())
        .limit(20)
    ).all()


def _correction_items_for(business: Business) -> list[dict]:
    if business.correction_items:
        return list(business.correction_items)
    if business.correction_document:
        return [{"target": business.correction_document, "reason": business.verification_reason or "Correction requested."}]
    return []


def _verification_status_view(session, business: Business) -> VerificationStatus:
    docs = list(
        session.scalars(
            select(VerificationDocument)
            .where(VerificationDocument.business_id == business.id)
            .order_by(VerificationDocument.id)
        )
    )
    required = required_documents_for(business)
    missing = missing_documents(business, docs)
    threshold = mismatch_assistance_threshold()
    can_assist = (
        not business.identity_passed
        and not business.permanently_rejected
        and business.identity_mismatch_count >= threshold
        and business.verification_status in ("pending", "rejected", "needs_review")
    )
    return VerificationStatus(
        business_name=business.name, trade_license_no=business.trade_license_no,
        id=business.id,
        receipts=recent_receipts(session, business),
        verification_status=business.verification_status,
        verified=business.verified,
        mode=business.registration_mode,
        identity_passed=business.identity_passed,
        identity_mismatch_count=business.identity_mismatch_count,
        assistance_requested=business.assistance_requested,
        can_request_assistance=can_assist,
        permanently_rejected=business.permanently_rejected,
        proprietor=business.represents_id is None,
        represents_id=business.represents_id,
        staff_active=business.staff_active,
        phone_verified=business.phone_verified,
        required_documents=required,
        missing_documents=missing,
        correction_items=_correction_items_for(business),
        pending_identity_update=business.pending_identity_update,
        documents=[DocumentOut.model_validate(doc) for doc in docs],
        reason=business.verification_reason,
    )


def _admin_queue_item(business: Business) -> AdminQueueItem:
    return AdminQueueItem(
        id=business.id,
        business_name=business.name,
        role=business.role,
        email=business.email,
        area=business.area,
        verification_status=business.verification_status,
        assistance_requested=business.assistance_requested,
        permanently_rejected=business.permanently_rejected,
        created_at=business.created_at,
    )


def _admin_detail_view(session, business: Business) -> AdminDetail:
    docs = list(
        session.scalars(
            select(VerificationDocument)
            .where(VerificationDocument.business_id == business.id)
            .order_by(VerificationDocument.id)
        )
    )
    reviews = list(
        session.scalars(
            select(VerificationReview)
            .where(VerificationReview.business_id == business.id)
            .order_by(VerificationReview.id)
        )
    )
    repeat_nid, rejected_nid = nid_match_counts(session, business)
    return AdminDetail(
        receipts=recent_receipts(session, business),
        mode=business.registration_mode,
        represents_id=business.represents_id,
        staff_active=business.staff_active,
        identity_passed=business.identity_passed,
        identity_mismatch_count=business.identity_mismatch_count,
        assistance_requested=business.assistance_requested,
        permanently_rejected=business.permanently_rejected,
        nid_repeat_matches=repeat_nid,
        nid_rejected_matches=rejected_nid,
        id=business.id,
        business_name=business.name,
        role=business.role,
        email=business.email,
        area=business.area,
        verification_status=business.verification_status,
        created_at=business.created_at,
        owner_name=business.owner_name,
        phone=business.phone,
        phone_verified=business.phone_verified,
        address=business.address,
        trade_license_no=business.trade_license_no,
        tin=business.tin,
        verification_reason=business.verification_reason,
        correction_items=_correction_items_for(business),
        pending_identity_update=business.pending_identity_update,
        documents=[DocumentOut.model_validate(doc) for doc in docs],
        reviews=[ReviewOut.model_validate(review) for review in reviews],
    )


def _resolve_represented_owner(session, data: Register, mode: str) -> int | None:
    if data.invite_code:
        invite_hash = hash_secret_code("staff-invite", data.invite_code.strip().upper())
        owner = session.scalar(
            select(Business).where(
                Business.staff_invite_code_hash == invite_hash,
                Business.staff_invite_expires_at > func.now(),
            ).with_for_update()
        )
        if (
            owner is None
            or not owner.verified
            or owner.represents_id is not None
            or owner.role != data.account_type
            or owner.registration_mode != mode
            or (owner.trade_license_no or "").casefold() != data.trade_license_no.casefold()
        ):
            raise HTTPException(422, "Invalid or expired staff invite code for this role and licence.")
        owner.staff_invite_code_hash = None
        owner.staff_invite_expires_at = None
        return owner.id

    if data.represents_phone:
        owner_phone = normalise_phone(data.represents_phone)
        owner = session.scalar(
            select(Business).where(
                Business.phone == owner_phone,
                Business.phone_verified.is_(True),
                Business.represents_id.is_(None),
                Business.verified.is_(True),
                Business.role == data.account_type,
                Business.registration_mode == mode,
            )
        )
        if owner is None or (owner.trade_license_no or "").casefold() != data.trade_license_no.casefold():
            raise HTTPException(422, "No verified business matched that proprietor phone and trade licence.")
        return owner.id

    return None


@registration_router.post("/register", response_model=RegisterOut, status_code=201)
def register(data: Register, session: Database):
    session.info["audit_actor"] = ("registration", "New applicant")
    email = str(data.email).strip().lower()
    phone = normalise_phone(data.phone)
    duplicate = session.scalar(
        select(Business.id)
        .where(or_(Business.email == email, Business.phone == phone))
        .limit(1)
    )
    if duplicate is not None:
        raise HTTPException(409, "An account with these details already exists.")

    mode = registration_mode()
    owner_id = _resolve_represented_owner(session, data, mode)

    business = Business(
        profile_photo=thumbnail(data.profile_photo),
        represents_id=owner_id,
        name=data.business_name,
        email=email,
        password_hash=password_hasher.hash(data.password),
        role=data.account_type,
        verified=False,
        allows_pending_edits=False,
        allows_pending_cancellations=False,
        owner_name=data.owner_name,
        phone=phone,
        address=data.address,
        area=canonical(data.area),
        trade_license_no=data.trade_license_no,
        tin=data.tin,
        verification_status="pending",
        registration_mode=mode,
    )
    if data.location:
        if business.role == "retailer":
            business.entrance_lat = data.location.latitude
            business.entrance_lng = data.location.longitude
        else:
            raise HTTPException(422, "Only retailers register a shop entrance.")
    session.add(business)
    try:
        session.commit()
    except IntegrityError:
        session.rollback()
        raise HTTPException(409, "An account with these details already exists.") from None
    return RegisterOut.model_validate(business)


@registration_router.get("/registration-mode")
def registration_environment():
    return {"mode": registration_mode()}


@verification_router.get("/status", response_model=VerificationStatus)
def verification_status(session: Database, account: Applicant):
    return _verification_status_view(session, account)


@verification_router.patch("/profile", response_model=VerificationStatus)
def edit_profile(data: ProfileEdit, session: Database, account: Applicant):
    business = session.scalar(
        select(Business).filter_by(id=account.id).with_for_update().execution_options(populate_existing=True)
    )
    if business.permanently_rejected:
        raise HTTPException(403, "This application has been permanently rejected.")
    if business.verification_status not in ("pending", "rejected"):
        raise HTTPException(409, "Profile details can only be edited while pending or rejected.")

    updates = data.model_dump(exclude_unset=True)
    if not updates:
        raise HTTPException(422, "Provide at least one field to update.")

    if "phone" in updates and updates["phone"] is not None:
        new_phone = normalise_phone(updates["phone"])
        if new_phone != business.phone:
            dup = session.scalar(select(Business.id).where(Business.phone == new_phone, Business.id != business.id).limit(1))
            if dup is not None:
                raise HTTPException(409, "An account with this phone number already exists.")
            business.phone = new_phone
            business.phone_verified = False
        _clear_correction_target(business, "field:phone")

    if "trade_license_no" in updates and updates["trade_license_no"] is not None:
        new_tl = updates["trade_license_no"]
        if new_tl != business.trade_license_no:
            business.trade_license_no = new_tl
            tl_docs = session.scalars(
                select(VerificationDocument).where(
                    VerificationDocument.business_id == business.id,
                    VerificationDocument.doc_type == "trade_license",
                )
            ).all()
            storage = get_document_storage()
            for doc in tl_docs:
                ext = "." + doc.stored_name.rsplit(".", 1)[-1] if "." in doc.stored_name else ".pdf"
                try:
                    raw = storage.read(document_storage_key(doc))
                    ocr = analyze_licence_bytes(raw, ext, new_tl)
                    doc.licence_read = ocr.status
                    doc.extracted_fields = ocr.fields
                except HTTPException:
                    doc.licence_read = "manual_review"
                    doc.extracted_fields = None
        _clear_correction_target(business, "field:trade_license_no")

    field_map = {
        "business_name": ("name", "field:business_name"),
        "owner_name": ("owner_name", "field:owner_name"),
        "address": ("address", "field:address"),
        "area": ("area", "field:area"),
        "tin": ("tin", "field:tin"),
    }
    for payload_key, (attr, corr_key) in field_map.items():
        if payload_key in updates:
            setattr(business, attr, updates[payload_key])
            _clear_correction_target(business, corr_key)

    session.commit()
    return _verification_status_view(session, business)


@verification_router.patch("/business-identity", response_model=VerificationStatus)
def update_business_identity(data: BusinessIdentityUpdate, session: Database, account: Applicant):
    business = session.scalar(
        select(Business).filter_by(id=account.id).with_for_update().execution_options(populate_existing=True)
    )
    if not business.verified or business.represents_id is not None:
        raise HTTPException(403, "Verified proprietor access is required.")
    updates = data.model_dump(exclude_unset=True)
    if not updates:
        raise HTTPException(422, "Provide at least one field to update.")

    if "business_name" in updates and updates["business_name"] is not None:
        business.name = updates["business_name"]
    if "address" in updates and updates["address"] is not None:
        business.address = updates["address"]
    if "area" in updates and updates["area"] is not None:
        business.area = canonical(updates["area"])

    staged = dict(business.pending_identity_update or {})
    regulated_changed = False
    if "phone" in updates and updates["phone"] is not None:
        new_phone = normalise_phone(updates["phone"])
        if new_phone != business.phone:
            dup = session.scalar(select(Business.id).where(Business.phone == new_phone, Business.id != business.id).limit(1))
            if dup is not None:
                raise HTTPException(409, "An account with this phone number already exists.")
            code = f"{secrets.randbelow(10**6):06d}"
            staged["phone"] = new_phone
            staged["phone_code_hash"] = hash_secret_code(f"renewal-phone:{business.id}", code)
            staged["phone_verified"] = False
            send_sms(new_phone, f"Your LenDen phone change verification code is {code}.")
            if registration_mode() == "demo":
                staged["demo_phone_code"] = code
            else:
                staged.pop("demo_phone_code", None)
            regulated_changed = True
    if "trade_license_no" in updates and updates["trade_license_no"] is not None:
        if updates["trade_license_no"] != business.trade_license_no:
            staged["trade_license_no"] = updates["trade_license_no"]
            regulated_changed = True
    if "tin" in updates and updates["tin"] is not None:
        if updates["tin"] != business.tin:
            staged["tin"] = updates["tin"]
            regulated_changed = True

    if regulated_changed:
        staged["status"] = "needs_review" if ("trade_license_no" in staged or "tin" in staged) else "pending_otp"
        staged["requested_at"] = datetime.now(timezone.utc).isoformat()
        business.pending_identity_update = staged

    session.commit()
    return _verification_status_view(session, business)


@verification_router.post("/business-identity/documents", response_model=DocumentOut, status_code=201)
def upload_renewal_document(
    session: Database,
    account: Applicant,
    doc_type: Annotated[Literal["trade_license", "tin_certificate"], Form(...)],
    file: UploadFile,
):
    business = session.scalar(
        select(Business).filter_by(id=account.id).with_for_update().execution_options(populate_existing=True)
    )
    if not business.verified or business.represents_id is not None:
        raise HTTPException(403, "Verified proprietor access is required.")
    if not business.pending_identity_update:
        raise HTTPException(409, "Start a regulated business identity update before uploading renewal documents.")
    doc = save_document(session, business, doc_type, file, allow_verified_renewal=True)
    staged = dict(business.pending_identity_update)
    doc_ids = list(staged.get("document_ids") or [])
    doc_ids.append(doc.id)
    staged["document_ids"] = doc_ids
    staged["status"] = "needs_review"
    business.pending_identity_update = staged
    response = DocumentOut.model_validate(doc)
    session.commit()
    return response


@verification_router.post("/business-identity/verify-phone", response_model=VerificationStatus)
def verify_renewal_phone(data: OtpVerify, session: Database, account: Applicant):
    business = session.scalar(
        select(Business).filter_by(id=account.id).with_for_update().execution_options(populate_existing=True)
    )
    if not business.verified or business.represents_id is not None:
        raise HTTPException(403, "Verified proprietor access is required.")
    staged = dict(business.pending_identity_update or {})
    if not staged.get("phone") or not staged.get("phone_code_hash"):
        raise HTTPException(409, "No pending phone update found.")
    expected = hash_secret_code(f"renewal-phone:{business.id}", data.code)
    if not hmac.compare_digest(staged["phone_code_hash"], expected):
        raise HTTPException(400, "Incorrect code.")
    business.phone = staged.pop("phone")
    business.phone_verified = True
    staged.pop("phone_code_hash", None)
    staged.pop("demo_phone_code", None)
    staged.pop("phone_verified", None)
    if "trade_license_no" in staged or "tin" in staged:
        business.pending_identity_update = staged
    else:
        business.pending_identity_update = None
    session.commit()
    return _verification_status_view(session, business)


@admin_router.put("/{business_id}/represented-business/{owner_id}")
def link_claim(business_id: PathID, owner_id: PathID, session: Database, admin_user: Admin):
    claimant = session.scalar(select(Business).filter_by(id=business_id).with_for_update())
    owner = session.get(Business, owner_id)
    if claimant is None or owner is None or claimant.role == "admin":
        raise HTTPException(404, "Business not found.")
    if (
        claimant.verification_status != "needs_review"
        or not owner.verified
        or owner.represents_id is not None
        or claimant.role != owner.role
        or claimant.registration_mode != owner.registration_mode
        or not owner.trade_license_no
        or owner.trade_license_no.casefold() != (claimant.trade_license_no or "").casefold()
    ):
        raise HTTPException(409, "An existing verified business with a matching licence is required.")
    if claimant.represents_id != owner.id:
        claimant.represents_id = owner.id
        claimant.staff_active = False
        claimant.pricing_allowed = False
        set_status(session, claimant, "needs_review", "Awaiting proprietor confirmation.", reviewer_id=admin_user.id)
        session.commit()
    return _admin_detail_view(session, claimant)


@verification_router.get("/staff")
def staff_list(session: Database, account: Applicant):
    if not account.verified or account.represents_id is not None:
        raise HTTPException(403, "Proprietor access is required.")
    records = session.scalars(select(Business).filter_by(represents_id=account.id).order_by(Business.id))
    return [
        {
            "id": row.id,
            "name": row.owner_name,
            "email": row.email,
            "active": row.staff_active,
            "allow_pricing": row.pricing_allowed,
            "status": row.verification_status,
        }
        for row in records
    ]


@verification_router.post("/staff/invite")
def create_staff_invite(session: Database, account: Applicant):
    business = session.scalar(
        select(Business).filter_by(id=account.id).with_for_update().execution_options(populate_existing=True)
    )
    if not business.verified or business.represents_id is not None:
        raise HTTPException(403, "Verified proprietor access is required.")
    code, expires_at = issue_staff_invite(session, business)
    session.commit()
    return {"invite_code": code, "expires_at": expires_at}


@verification_router.put("/staff/{staff_id}")
def staff_access(staff_id: PathID, active: bool, session: Database, account: Applicant, allow_pricing: bool = False):
    if not account.verified or account.represents_id is not None:
        raise HTTPException(403, "Proprietor access is required.")
    staff = session.scalar(select(Business).filter_by(id=staff_id, represents_id=account.id).with_for_update())
    if staff is None:
        raise HTTPException(404, "Staff application not found.")
    if staff.staff_active and not active:
        staff.session_version += 1
    staff.staff_active = active
    staff.pricing_allowed = active and allow_pricing and account.role == "supplier"
    session.commit()
    return {"active": staff.staff_active, "allow_pricing": staff.pricing_allowed}


@verification_router.post("/staff/{staff_id}/send-confirmation", response_model=OtpSent)
def send_staff_confirmation(staff_id: PathID, session: Database, account: Applicant):
    staff = session.scalar(select(Business).filter_by(id=staff_id).with_for_update())
    if staff is None or staff.represents_id is None:
        raise HTTPException(404, "Staff application not found.")
    if account.id not in (staff.id, staff.represents_id):
        raise HTTPException(403, "Only the applicant or represented proprietor may request confirmation.")
    owner = session.get(Business, staff.represents_id)
    if owner is None or not owner.verified:
        raise HTTPException(409, "Represented business must be verified.")
    code = issue_staff_confirmation_otp(session, staff, owner)
    session.commit()
    return OtpSent(sent=True, expires_in=OTP_TTL_SECONDS, dev_code=code)


@verification_router.post("/staff/{staff_id}/confirm-otp")
def confirm_staff_otp(staff_id: PathID, data: OtpVerify, session: Database, account: Applicant):
    staff = session.scalar(select(Business).filter_by(id=staff_id).with_for_update())
    if staff is None or staff.represents_id is None:
        raise HTTPException(404, "Staff application not found.")
    if account.id not in (staff.id, staff.represents_id):
        raise HTTPException(403, "Only the applicant or represented proprietor may submit this confirmation code.")
    verify_staff_confirmation_otp(session, staff, data.code)
    session.commit()
    return {"staff_id": staff.id, "active": staff.staff_active}


class BrowserScan(BaseModel):
    # Summary only. This is client evidence, never a trusted production receipt.
    model_config = ConfigDict(extra="forbid", strict=True)
    samples: int = Field(ge=16, le=600)
    duration_ms: int = Field(ge=10000, le=45000)
    minimum: float = Field(ge=0.58, le=1)
    median: float = Field(ge=0.62, le=1)


@verification_router.post("/identity/demo/{outcome}", status_code=201)
def demo_identity(outcome: Literal["success", "face_mismatch", "provider_unavailable"],
                  session: Database, account: Applicant, scan: BrowserScan | None = None):
    if registration_mode() != "demo":
        raise HTTPException(404, "Demo verification is unavailable.")
    if outcome == "success" and (not scan or scan.minimum > scan.median):
        raise HTTPException(422, "Complete a new face scan.")
    return record_demo_attempt(session, account, outcome)


@verification_router.post("/identity/session", response_model=IdentitySessionOut, status_code=201)
def start_identity_session(request: Request, session: Database, account: Applicant):
    callback_url = str(request.url_for("identity_callback"))
    created = start_production_session(session, account, callback_url)
    return IdentitySessionOut(
        session_id=created.session_id,
        provider=created.provider,
        launch_url=created.launch_url,
        expires_at=created.expires_at,
    )


@verification_router.post("/identity/callback", name="identity_callback")
async def identity_callback(
    request: Request,
    session: Database,
    x_ekyc_signature: Annotated[str | None, Header()] = None,
):
    raw_body = await request.body()
    receipt = process_identity_callback(session, raw_body, x_ekyc_signature)
    return {
        "mode": receipt.mode,
        "outcome": receipt.outcome,
        "reference": receipt.reference,
        "reason": receipt.reason,
        "created_at": receipt.created_at,
    }


@verification_router.post("/identity/assistance", response_model=VerificationStatus)
def request_identity_assistance(session: Database, account: Applicant):
    business = request_mismatch_assistance(session, account)
    session.commit()
    return _verification_status_view(session, business)


@verification_router.post("/phone/send-otp", response_model=OtpSent)
def send_otp(session: Database, account: Applicant):
    code = issue_otp(session, account)
    session.commit()
    return OtpSent(sent=True, expires_in=OTP_TTL_SECONDS, dev_code=code)


@verification_router.post("/phone/verify-otp", response_model=VerificationStatus)
def verify_otp(data: OtpVerify, session: Database, account: Applicant):
    try:
        check_otp(session, account, data.code)
    except HTTPException:
        session.commit()
        raise
    session.commit()
    return _verification_status_view(session, account)


@verification_router.post("/documents", response_model=DocumentOut, status_code=201)
def upload_document(
    session: Database,
    account: Applicant,
    doc_type: Annotated[str, Form(...)],
    file: UploadFile,
):
    if doc_type not in ALLOWED_DOC_TYPES:
        raise HTTPException(422, f"doc_type must be one of: {', '.join(ALLOWED_DOC_TYPES)}.")
    doc = save_document(session, account, doc_type, file)
    response = DocumentOut.model_validate(doc)
    session.commit()
    return response


@verification_router.get("/documents", response_model=list[DocumentOut])
def list_documents(session: Database, account: Applicant):
    docs = session.scalars(
        select(VerificationDocument)
        .where(VerificationDocument.business_id == account.id)
        .order_by(VerificationDocument.id)
    )
    return [DocumentOut.model_validate(doc) for doc in docs]


@verification_router.delete("/documents/{document_id}", status_code=204)
def delete_document(document_id: PathID, session: Database, account: Applicant):
    if account.permanently_rejected:
        raise HTTPException(403, "This application has been permanently rejected.")
    if account.verification_status not in ("pending", "rejected"):
        raise HTTPException(409, "Documents cannot be removed in the current verification status.")
    doc = session.scalar(
        select(VerificationDocument).where(
            VerificationDocument.id == document_id,
            VerificationDocument.business_id == account.id,
        )
    )
    if doc is None:
        raise HTTPException(404, "Document not found.")
    key = document_storage_key(doc)
    session.delete(doc)
    session.commit()
    get_document_storage().delete(key)
    return None


@verification_router.post("/submit", response_model=SubmitOut)
def submit_verification(session: Database, account: Applicant):
    new_status, reasons = submit(session, account)
    session.commit()
    return SubmitOut(verification_status=new_status, reasons=reasons)


@admin_router.get("", response_model=list[AdminQueueItem])
def list_queue(
    session: Database,
    admin_user: Admin,
    status: Literal["pending", "needs_review", "approved", "rejected", ""] | None = "needs_review",
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
):
    query = select(Business).where(Business.role.in_(["retailer", "supplier"]), Business.registration_mode == registration_mode())
    if status:
        query = query.where(Business.verification_status == status)
    rows = session.scalars(
        query.order_by(Business.created_at.desc(), Business.id.desc())
        .offset(offset)
        .limit(limit)
    )
    return [_admin_queue_item(row) for row in rows]


@admin_router.get("/{business_id}", response_model=AdminDetail)
def get_application(business_id: PathID, session: Database, admin_user: Admin):
    business = session.get(Business, business_id)
    if business is None or business.role == "admin" or business.registration_mode != registration_mode():
        raise HTTPException(404, "Business application not found.")
    return _admin_detail_view(session, business)


@admin_router.get("/{business_id}/documents/{document_id}")
def download_document(
    business_id: PathID,
    document_id: PathID,
    session: Database,
    admin_user: Admin,
):
    doc = session.scalar(
        select(VerificationDocument)
        .join(Business, VerificationDocument.business_id == Business.id)
        .where(
            VerificationDocument.id == document_id,
            VerificationDocument.business_id == business_id,
            Business.role.in_(["retailer", "supplier"]),
            Business.registration_mode == registration_mode(),
        )
    )
    if doc is None:
        raise HTTPException(404, "Document not found.")

    content = get_document_storage().read(document_storage_key(doc))
    safe_name = doc.original_name.replace('"', "")
    return Response(
        content=content,
        media_type=doc.content_type,
        headers={
            "Content-Disposition": f'attachment; filename="{safe_name}"',
            "X-Content-Type-Options": "nosniff",
        },
    )


@admin_router.post("/{business_id}/decision", response_model=AdminDetail)
def decide_application(
    business_id: PathID,
    data: Decision,
    session: Database,
    admin_user: Admin,
):
    business = session.scalar(
        select(Business)
        .where(Business.id == business_id, Business.role.in_(["retailer", "supplier"]), Business.registration_mode == registration_mode())
        .with_for_update()
    )
    if business is None:
        raise HTTPException(404, "Business application not found.")
    if business.verification_status != "needs_review":
        raise HTTPException(409, "Only applications with status 'needs_review' can be decided.")

    if data.decision == "approve":
        require_identity(business)
        if not business.phone_verified or missing_documents(business, list(session.scalars(
            select(VerificationDocument).filter_by(business_id=business.id)
        ))):
            raise HTTPException(409, "Verify the phone and submit all required documents first.")
        if business.represents_id is not None and not business.staff_active:
            raise HTTPException(409, "Proprietor confirmation is required.")
        duplicate = session.scalar(
            select(Business.id).where(
                Business.id != business.id,
                Business.represents_id.is_(None),
                Business.verified.is_(True),
                Business.registration_mode == business.registration_mode,
                func.lower(Business.trade_license_no) == (business.trade_license_no or "").lower(),
            ).limit(1)
        )
        if duplicate is not None and business.represents_id != duplicate:
            raise HTTPException(409, "Resolve the existing business claim before approval.")
        if business.represents_id is None and not (business.trade_license_no or "").strip():
            raise HTTPException(409, "Request the missing trade licence number first.")
        if business.represents_id is None and not ((data.issuer_method or "").strip() and (data.issuer_result or "").strip()):
            raise HTTPException(422, "Record the issuer contact method and confirmation.")
        business.assistance_requested = False
        set_status(
            session,
            business,
            "approved",
            (f"{data.issuer_method}: {data.issuer_result}" if data.issuer_method else data.reason or "Approved by administrator."),
            reviewer_id=admin_user.id,
            automatic=False,
        )
    elif data.decision == "correct":
        items = (
            [item.model_dump() for item in data.correction_items]
            if data.correction_items
            else [{"target": data.document_type, "reason": data.reason}]
        )
        business.correction_items = items
        doc_targets = [i["target"] for i in items if not str(i["target"]).startswith("field:")]
        business.correction_document = doc_targets[0] if doc_targets else None
        summary = "; ".join(f"{i['target']}: {i['reason']}" for i in items)
        set_status(session, business, "pending", f"Correct {summary}"[:400], reviewer_id=admin_user.id)
    else:
        business.permanently_rejected = data.permanent
        set_status(
            session,
            business,
            "rejected",
            data.reason,
            reviewer_id=admin_user.id,
            automatic=False,
        )
    session.commit()
    return _admin_detail_view(session, business)


@admin_router.post("/{business_id}/identity-update/decision", response_model=AdminDetail)
def decide_identity_update(
    business_id: PathID,
    data: RenewalDecision,
    session: Database,
    admin_user: Admin,
):
    business = session.scalar(
        select(Business)
        .where(Business.id == business_id, Business.role.in_(["retailer", "supplier"]), Business.registration_mode == registration_mode())
        .with_for_update()
    )
    if business is None or not business.pending_identity_update:
        raise HTTPException(404, "Pending identity update not found.")
    staged = dict(business.pending_identity_update)
    if data.decision == "approve":
        if "trade_license_no" in staged:
            renewed = session.scalar(select(VerificationDocument.id).where(
                VerificationDocument.id.in_(staged.get("document_ids", [])),
                VerificationDocument.business_id == business.id,
                VerificationDocument.doc_type == "trade_license",
            ))
            if not renewed:
                raise HTTPException(409, "Upload the new trade licence before approval.")
        if ("trade_license_no" in staged or "tin" in staged) and not (
            (data.issuer_method or "").strip() and (data.issuer_result or "").strip()
        ):
            raise HTTPException(422, "Record the issuer contact method and confirmation.")
        if "trade_license_no" in staged:
            business.trade_license_no = staged["trade_license_no"]
        if "tin" in staged:
            business.tin = staged["tin"]
        business.pending_identity_update = None
        note = f"{data.issuer_method}: {data.issuer_result}" if data.issuer_method else data.reason or "Identity update approved."
        session.add(
            VerificationReview(
                business_id=business.id,
                reviewer_id=admin_user.id,
                decision="approved",
                automatic=False,
                reason=note[:400],
            )
        )
    else:
        business.pending_identity_update = None
        session.add(
            VerificationReview(
                business_id=business.id,
                reviewer_id=admin_user.id,
                decision="rejected",
                automatic=False,
                reason=(data.reason or "Identity update rejected.")[:400],
            )
        )
    session.commit()
    return _admin_detail_view(session, business)

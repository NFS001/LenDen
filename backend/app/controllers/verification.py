from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Form, HTTPException, Path, Query, UploadFile
from fastapi.responses import FileResponse
from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError

from app.core.auth import Account, Database, password_hasher
from app.models.core import Business
from app.core.environment import registration_mode
from app.services.identity import record_demo_attempt, require_identity
from app.services.verification import (
    ALLOWED_DOC_TYPES,
    OTP_TTL_SECONDS,
    REQUIRED_DOCS,
    check_otp,
    issue_otp,
    missing_documents,
    normalise_phone,
    save_document,
    set_status,
    submit,
    upload_dir,
)
from app.models.verification import IdentityReceipt, VerificationDocument, VerificationReview
from app.views.verification import (
    AdminDetail,
    AdminQueueItem,
    Decision,
    DocumentOut,
    OtpSent,
    OtpVerify,
    Register,
    RegisterOut,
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
    if account.role == "admin":
        raise HTTPException(403, "A retailer or supplier account is required.")
    return account


Admin = Annotated[Business, Depends(admin)]
Applicant = Annotated[Business, Depends(applicant)]

registration_router = APIRouter(prefix="/auth", tags=["Authentication"])
verification_router = APIRouter(prefix="/verification", tags=["Verification"])
admin_router = APIRouter(prefix="/admin/verification", tags=["Admin Verification"])


def recent_receipts(session, business):
    return session.scalars(select(IdentityReceipt).where(
        IdentityReceipt.business_id == business.id, IdentityReceipt.expires_at > func.now()
    ).order_by(IdentityReceipt.id.desc()).limit(20)).all()


def _verification_status_view(session, business: Business) -> VerificationStatus:
    docs = list(
        session.scalars(
            select(VerificationDocument)
            .where(VerificationDocument.business_id == business.id)
            .order_by(VerificationDocument.id)
        )
    )
    required = REQUIRED_DOCS[business.role]
    missing = missing_documents(business, docs)
    return VerificationStatus(
        receipts=recent_receipts(session, business),
        verification_status=business.verification_status,
        verified=business.verified,
        mode=business.registration_mode,
        identity_passed=business.identity_passed,
        proprietor=business.represents_id is None,
        phone_verified=business.phone_verified,
        required_documents=required,
        missing_documents=missing,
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
    return AdminDetail(
        receipts=recent_receipts(session, business),
        mode=business.registration_mode, represents_id=business.represents_id, staff_active=business.staff_active,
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
        documents=[DocumentOut.model_validate(doc) for doc in docs],
        reviews=[ReviewOut.model_validate(review) for review in reviews],
    )


@registration_router.post("/register", response_model=RegisterOut, status_code=201)
def register(data: Register, session: Database):
    email = str(data.email).strip().lower()
    phone = normalise_phone(data.phone)
    duplicate = session.scalar(
        select(Business.id)
        .where(or_(Business.email == email, Business.phone == phone))
        .limit(1)
    )
    if duplicate is not None:
        raise HTTPException(409, "An account with these details already exists.")

    if data.represents_id is not None:
        owner = session.get(Business, data.represents_id)
        if (owner is None or not owner.verified or owner.represents_id is not None
                or owner.role != data.account_type or owner.registration_mode != registration_mode()
                or (owner.trade_license_no or "").casefold() != data.trade_license_no.casefold()):
            raise HTTPException(422, "Select an approved business with the same role and licence.")

    business = Business(
        represents_id=data.represents_id,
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
        area=data.area,
        trade_license_no=data.trade_license_no,
        tin=data.tin,
        verification_status="pending",
        registration_mode=registration_mode(),
    )
    session.add(business)
    try:
        session.commit()
    except IntegrityError:
        session.rollback()
        raise HTTPException(409, "An account with these details already exists.") from None
    return RegisterOut.model_validate(business)


@verification_router.get("/status", response_model=VerificationStatus)
def verification_status(session: Database, account: Applicant):
    return _verification_status_view(session, account)


@admin_router.put("/{business_id}/represented-business/{owner_id}")
def link_claim(business_id: PathID, owner_id: PathID, session: Database, admin_user: Admin):
    claimant = session.scalar(select(Business).filter_by(id=business_id).with_for_update())
    owner = session.get(Business, owner_id)
    if claimant is None or owner is None or claimant.role == "admin":
        raise HTTPException(404, "Business not found.")
    if (claimant.verification_status != "needs_review" or not owner.verified or owner.represents_id is not None
            or claimant.role != owner.role or claimant.registration_mode != owner.registration_mode
            or not owner.trade_license_no or owner.trade_license_no.casefold() != (claimant.trade_license_no or "").casefold()):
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
    return [{"id": row.id, "name": row.owner_name, "active": row.staff_active,
             "allow_pricing": row.pricing_allowed, "status": row.verification_status} for row in records]


@verification_router.put("/staff/{staff_id}")
def staff_access(staff_id: PathID, active: bool, session: Database, account: Applicant, allow_pricing: bool = False):
    if not account.verified or account.represents_id is not None:
        raise HTTPException(403, "Proprietor access is required.")
    staff = session.scalar(select(Business).filter_by(id=staff_id, represents_id=account.id).with_for_update())
    if staff is None:
        raise HTTPException(404, "Staff application not found.")
    staff.staff_active = active
    staff.pricing_allowed = active and allow_pricing and account.role == "supplier"
    session.commit()
    return {"active": staff.staff_active, "allow_pricing": staff.pricing_allowed}


@registration_router.get("/registration-mode")
def registration_environment():
    return {"mode": registration_mode()}


@verification_router.post("/identity/demo/{outcome}", status_code=201)
def demo_identity(outcome: Literal["success", "face_mismatch", "provider_unavailable"], session: Database, account: Applicant):
    return record_demo_attempt(session, account, outcome)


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
    file_path = upload_dir() / str(account.id) / doc.stored_name
    session.delete(doc)
    session.commit()
    try:
        file_path.unlink(missing_ok=True)
    except OSError:
        pass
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
    status: Literal["pending", "needs_review", "approved", "rejected"] = "needs_review",
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
):
    rows = session.scalars(
        select(Business)
        .where(Business.role != "admin", Business.verification_status == status, Business.registration_mode == registration_mode())
        .order_by(Business.created_at.desc(), Business.id.desc())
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
            Business.role != "admin",
            Business.registration_mode == registration_mode(),
        )
    )
    if doc is None:
        raise HTTPException(404, "Document not found.")

    file_path = upload_dir() / str(business_id) / doc.stored_name
    if not file_path.is_file():
        raise HTTPException(404, "Document file not found.")

    return FileResponse(
        path=file_path,
        media_type=doc.content_type,
        filename=doc.original_name,
        content_disposition_type="attachment",
        headers={"X-Content-Type-Options": "nosniff"},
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
        .where(Business.id == business_id, Business.role != "admin", Business.registration_mode == registration_mode())
        .with_for_update()
    )
    if business is None:
        raise HTTPException(404, "Business application not found.")
    if business.verification_status != "needs_review":
        raise HTTPException(409, "Only applications with status 'needs_review' can be decided.")

    if data.decision == "approve":
        require_identity(business)
        if business.represents_id is not None and not business.staff_active:
            raise HTTPException(409, "Proprietor confirmation is required.")
        duplicate = session.scalar(select(Business.id).where(
            Business.id != business.id, Business.represents_id.is_(None), Business.verified.is_(True),
            Business.registration_mode == business.registration_mode,
            func.lower(Business.trade_license_no) == (business.trade_license_no or "").lower(),
        ).limit(1))
        if duplicate is not None and business.represents_id != duplicate:
            raise HTTPException(409, "Resolve the existing business claim before approval.")
        if business.registration_mode != "demo" and not (data.issuer_method and data.issuer_result):
            raise HTTPException(422, "Record the issuer contact method and confirmation.")
        set_status(
            session,
            business,
            "approved",
            (f"{data.issuer_method}: {data.issuer_result}" if data.issuer_method else data.reason or "Approved by administrator."),
            reviewer_id=admin_user.id,
            automatic=False,
        )
    elif data.decision == "correct":
        business.correction_document = data.document_type
        set_status(session, business, "pending", f"Correct {data.document_type}: {data.reason}"[:400], reviewer_id=admin_user.id)
    else:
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

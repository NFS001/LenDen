from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, model_validator


class RequestModel(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class FromDatabase(BaseModel):
    model_config = ConfigDict(from_attributes=True)


CorrectionTarget = Literal[
    "trade_license",
    "tin_certificate",
    "authorization",
    "shop_photo",
    "other",
    "field:business_name",
    "field:owner_name",
    "field:phone",
    "field:address",
    "field:area",
    "field:trade_license_no",
    "field:tin",
]


class CorrectionItem(RequestModel):
    target: CorrectionTarget
    reason: Annotated[str, Field(min_length=3, max_length=200)]


class RegistrationPin(RequestModel):
    latitude: float = Field(ge=-90, le=90, strict=True)
    longitude: float = Field(ge=-180, le=180, strict=True)


class Register(RequestModel):
    profile_photo: str | None = None
    location: RegistrationPin | None = None
    invite_code: Annotated[str | None, Field(min_length=4, max_length=64)] = None
    represents_phone: Annotated[str | None, Field(min_length=5, max_length=20)] = None
    account_type: Literal["retailer", "supplier"]
    business_name: Annotated[str, Field(min_length=2, max_length=120)]
    owner_name: Annotated[str, Field(min_length=2, max_length=120)]
    email: Annotated[EmailStr, Field(max_length=254)]
    password: Annotated[str, Field(min_length=12, max_length=256)]
    phone: Annotated[str, Field(min_length=5, max_length=20)]
    address: Annotated[str, Field(min_length=5, max_length=255)]
    area: Annotated[str, Field(min_length=2, max_length=100)]
    trade_license_no: Annotated[str, Field(max_length=40)] = ""
    tin: Annotated[str | None, Field(min_length=1, max_length=20)] = None

    @model_validator(mode="after")
    def validate_registration(self):
        if self.location and (self.invite_code or self.represents_phone):
            raise ValueError("Representatives use the proprietor's saved location.")
        if self.invite_code and self.represents_phone:
            raise ValueError("Choose one representative linking method.")
        if self.account_type == "supplier" and not self.tin:
            raise ValueError("TIN is required for supplier registration.")
        return self


class RegisterOut(FromDatabase):
    id: int
    email: str
    role: str
    verification_status: str
    represents_id: int | None = None


class ProfileEdit(RequestModel):
    business_name: Annotated[str | None, Field(min_length=2, max_length=120)] = None
    owner_name: Annotated[str | None, Field(min_length=2, max_length=120)] = None
    phone: Annotated[str | None, Field(min_length=5, max_length=20)] = None
    address: Annotated[str | None, Field(min_length=5, max_length=255)] = None
    area: Annotated[str | None, Field(min_length=2, max_length=100)] = None
    trade_license_no: Annotated[str | None, Field(min_length=1, max_length=40)] = None
    tin: Annotated[str | None, Field(min_length=1, max_length=20)] = None


class BusinessIdentityUpdate(RequestModel):
    business_name: Annotated[str | None, Field(min_length=2, max_length=120)] = None
    address: Annotated[str | None, Field(min_length=5, max_length=255)] = None
    area: Annotated[str | None, Field(min_length=2, max_length=100)] = None
    phone: Annotated[str | None, Field(min_length=5, max_length=20)] = None
    trade_license_no: Annotated[str | None, Field(min_length=1, max_length=40)] = None
    tin: Annotated[str | None, Field(min_length=1, max_length=20)] = None


class OtpVerify(RequestModel):
    code: Annotated[str, Field(pattern=r"^\d{6}$")]


class OtpSent(BaseModel):
    sent: bool
    expires_in: int
    dev_code: str | None = None


class IdentitySessionOut(BaseModel):
    session_id: str
    provider: str
    launch_url: str
    expires_at: datetime


class DocumentOut(FromDatabase):
    licence_read: str | None
    extracted_fields: dict | None = None
    id: int
    doc_type: str
    original_name: str
    size_bytes: int
    uploaded_at: datetime


class ReceiptOut(FromDatabase):
    mode: str
    reference: str
    outcome: str
    reason: str | None = None
    created_at: datetime


class VerificationStatus(BaseModel):
    id: int
    receipts: list[ReceiptOut]
    mode: Literal["demo", "production"]
    identity_passed: bool
    identity_mismatch_count: int = 0
    assistance_requested: bool = False
    can_request_assistance: bool = False
    permanently_rejected: bool = False
    business_name: str
    trade_license_no: str | None
    proprietor: bool
    represents_id: int | None = None
    staff_active: bool = False
    verification_status: str
    verified: bool
    phone_verified: bool
    required_documents: list[str]
    missing_documents: list[str]
    correction_items: list[dict] = []
    pending_identity_update: dict | None = None
    documents: list[DocumentOut]
    reason: str | None


class SubmitOut(BaseModel):
    verification_status: str
    reasons: list[str]


class AdminQueueItem(BaseModel):
    id: int
    business_name: str
    role: str
    email: str
    area: str | None
    verification_status: str
    assistance_requested: bool = False
    permanently_rejected: bool = False
    created_at: datetime


class ReviewOut(FromDatabase):
    decision: str
    automatic: bool
    reason: str | None
    at: datetime


class AdminDetail(AdminQueueItem):
    receipts: list[ReceiptOut]
    mode: str
    represents_id: int | None
    staff_active: bool
    identity_passed: bool = False
    identity_mismatch_count: int = 0
    nid_repeat_matches: int = 0
    nid_rejected_matches: int = 0
    owner_name: str | None
    phone: str | None
    phone_verified: bool
    address: str | None
    trade_license_no: str | None
    tin: str | None
    verification_reason: str | None
    correction_items: list[dict] = []
    pending_identity_update: dict | None = None
    documents: list[DocumentOut]
    reviews: list[ReviewOut]


class Decision(RequestModel):
    issuer_method: Annotated[str | None, Field(min_length=3, max_length=100)] = None
    issuer_result: Annotated[str | None, Field(min_length=3, max_length=180)] = None
    decision: Literal["approve", "reject", "correct"]
    permanent: bool = False
    document_type: Literal["trade_license", "tin_certificate", "authorization", "shop_photo", "other"] | None = None
    correction_items: Annotated[list[CorrectionItem] | None, Field(min_length=1, max_length=10)] = None
    reason: Annotated[str | None, Field(max_length=400)] = None

    @model_validator(mode="after")
    def validate_reason(self):
        if self.reason == "":
            self.reason = None
        if self.decision == "correct" and not self.document_type and not self.correction_items:
            raise ValueError("Select at least one document or field to correct.")
        if self.decision in {"reject", "correct"} and (self.reason is None or not 5 <= len(self.reason) <= 400):
            raise ValueError("A reason between 5 and 400 characters is required.")
        return self


class RenewalDecision(RequestModel):
    decision: Literal["approve", "reject"]
    issuer_method: Annotated[str | None, Field(min_length=3, max_length=100)] = None
    issuer_result: Annotated[str | None, Field(min_length=3, max_length=180)] = None
    reason: Annotated[str | None, Field(max_length=400)] = None

    @model_validator(mode="after")
    def validate_decision(self):
        if self.reason == "":
            self.reason = None
        if self.decision == "reject" and (self.reason is None or not 5 <= len(self.reason) <= 400):
            raise ValueError("A rejection reason between 5 and 400 characters is required.")
        return self

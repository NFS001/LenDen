from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, model_validator


class RequestModel(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class FromDatabase(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class Register(RequestModel):
    represents_id: Annotated[int | None, Field(gt=0)] = None
    account_type: Literal["retailer", "supplier"]
    business_name: Annotated[str, Field(min_length=2, max_length=120)]
    owner_name: Annotated[str, Field(min_length=2, max_length=120)]
    email: Annotated[EmailStr, Field(max_length=254)]
    password: Annotated[str, Field(min_length=12, max_length=256)]
    phone: Annotated[str, Field(min_length=5, max_length=20)]
    address: Annotated[str, Field(min_length=5, max_length=255)]
    area: Annotated[str, Field(min_length=2, max_length=100)]
    trade_license_no: Annotated[str, Field(min_length=1, max_length=40)]
    tin: Annotated[str | None, Field(min_length=1, max_length=20)] = None

    @model_validator(mode="after")
    def require_supplier_tin(self):
        if self.account_type == "supplier" and not self.tin:
            raise ValueError("TIN is required for supplier registration.")
        return self


class RegisterOut(FromDatabase):
    id: int
    email: str
    role: str
    verification_status: str


class OtpVerify(RequestModel):
    code: Annotated[str, Field(pattern=r"^\d{6}$")]


class OtpSent(BaseModel):
    sent: bool
    expires_in: int
    dev_code: str | None = None


class DocumentOut(FromDatabase):
    licence_read: str | None
    id: int
    doc_type: str
    original_name: str
    size_bytes: int
    uploaded_at: datetime


class ReceiptOut(FromDatabase):
    mode: str
    reference: str
    outcome: str
    created_at: datetime


class VerificationStatus(BaseModel):
    receipts: list[ReceiptOut]
    mode: Literal["demo", "production"]
    identity_passed: bool
    proprietor: bool
    verification_status: str
    verified: bool
    phone_verified: bool
    required_documents: list[str]
    missing_documents: list[str]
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
    owner_name: str | None
    phone: str | None
    phone_verified: bool
    address: str | None
    trade_license_no: str | None
    tin: str | None
    verification_reason: str | None
    documents: list[DocumentOut]
    reviews: list[ReviewOut]


class Decision(RequestModel):
    issuer_method: Annotated[str | None, Field(min_length=3, max_length=100)] = None
    issuer_result: Annotated[str | None, Field(min_length=3, max_length=180)] = None
    decision: Literal["approve", "reject", "correct"]
    document_type: Literal["trade_license", "tin_certificate", "shop_photo", "other"] | None = None
    reason: Annotated[str | None, Field(max_length=400)] = None

    @model_validator(mode="after")
    def validate_reason(self):
        if self.reason == "":
            self.reason = None
        if self.decision == "correct" and not self.document_type:
            raise ValueError("Select the document to correct.")
        if self.decision in {"reject", "correct"} and (self.reason is None or not 5 <= len(self.reason) <= 400):
            raise ValueError("A rejection reason between 5 and 400 characters is required.")
        return self

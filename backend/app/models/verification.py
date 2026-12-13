from datetime import datetime

from sqlalchemy import Boolean, CheckConstraint, DateTime, ForeignKey, Integer, JSON, String, func, text
from sqlalchemy.orm import Mapped, mapped_column

from app.models.core import Base


class VerificationDocument(Base):
    __tablename__ = "verification_documents"
    __table_args__ = (
        CheckConstraint(
            "doc_type IN ('trade_license', 'tin_certificate', 'authorization', 'nid', 'shop_photo', 'other')",
            name="document_type",
        ),
        CheckConstraint("size_bytes > 0", name="verification_documents_size_bytes_check"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    business_id: Mapped[int] = mapped_column(ForeignKey("businesses.id"), index=True)
    doc_type: Mapped[str] = mapped_column(String(24))
    original_name: Mapped[str] = mapped_column(String(200))
    stored_name: Mapped[str] = mapped_column(String(64), unique=True)
    content_type: Mapped[str] = mapped_column(String(60))
    size_bytes: Mapped[int] = mapped_column(Integer)
    sha256: Mapped[str] = mapped_column(String(64))
    licence_read: Mapped[str | None] = mapped_column(String(32))
    extracted_fields: Mapped[dict | None] = mapped_column(JSON)
    storage_key: Mapped[str | None] = mapped_column(String(255))
    uploaded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class IdentityReceipt(Base):
    __tablename__ = "identity_receipts"

    id: Mapped[int] = mapped_column(primary_key=True)
    business_id: Mapped[int] = mapped_column(ForeignKey("businesses.id"), index=True)
    mode: Mapped[str] = mapped_column(String(12))
    outcome: Mapped[str] = mapped_column(String(24))
    reference: Mapped[str] = mapped_column(String(40), unique=True)
    reason: Mapped[str | None] = mapped_column(String(255))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)


class PhoneOtp(Base):
    __tablename__ = "phone_otps"

    id: Mapped[int] = mapped_column(primary_key=True)
    business_id: Mapped[int] = mapped_column(ForeignKey("businesses.id"), index=True)
    code_hash: Mapped[str] = mapped_column(String(64))  # HMAC-SHA256 hex
    attempts: Mapped[int] = mapped_column(Integer, default=0, server_default=text("0"))
    consumed: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class VerificationReview(Base):
    __tablename__ = "verification_reviews"
    __table_args__ = (
        CheckConstraint(
            "decision IN ('approved', 'rejected', 'needs_review', 'pending')",
            name="review_decision",
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    business_id: Mapped[int] = mapped_column(ForeignKey("businesses.id"), index=True)
    reviewer_id: Mapped[int | None] = mapped_column(ForeignKey("businesses.id"))
    decision: Mapped[str] = mapped_column(String(16))
    automatic: Mapped[bool] = mapped_column(Boolean)
    reason: Mapped[str | None] = mapped_column(String(400))
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

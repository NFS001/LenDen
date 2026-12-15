from datetime import datetime
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field


class RequestModel(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class FromDatabase(BaseModel):
    model_config = ConfigDict(from_attributes=True)


NotificationCategory = Literal[
    "low_stock",
    "reorder_alert",
    "order_update",
    "delivery_progress",
    "complaint",
    "payment_deadline",
    "account_security",
    "system",
]


class NotificationOut(FromDatabase):
    id: int
    business_id: int
    category: str
    title: str
    body: str
    link: str | None
    related_type: str | None
    related_id: str | None
    created_at: datetime
    read_at: datetime | None


class NotificationPage(BaseModel):
    items: list[NotificationOut]
    total: int
    unread_count: int


class UnreadCountOut(BaseModel):
    unread_count: int


class NotificationPreferenceItem(BaseModel):
    category: NotificationCategory
    in_app_enabled: bool
    email_enabled: bool


class NotificationPreferencesUpdate(RequestModel):
    preferences: Annotated[list[NotificationPreferenceItem], Field(min_length=1, max_length=20)]


class BusinessAdminOut(FromDatabase):
    id: int
    name: str
    email: str
    role: str
    verified: bool
    verification_status: str
    phone: str | None
    area: str | None
    suspended: bool
    suspended_reason: str | None
    suspended_at: datetime | None
    created_at: datetime


class SuspendRequest(RequestModel):
    reason: Annotated[str, Field(min_length=5, max_length=400)]


class AuditLogOut(FromDatabase):
    id: int
    actor_id: int | None
    actor_email: str | None
    actor_role: str | None
    action: str
    record_type: str
    record_id: str | None
    before_values: dict[str, Any] | None
    after_values: dict[str, Any] | None
    detail: str | None
    created_at: datetime


class AuditLogPage(BaseModel):
    items: list[AuditLogOut]
    total: int


class FailedLoginBurst(BaseModel):
    actor_id: int | None
    actor_email: str | None
    attempts: int
    last_attempt_at: datetime


class LargeStockAdjustment(BaseModel):
    audit_id: int
    actor_id: int | None
    actor_email: str | None
    action: str
    record_id: str | None
    delta: float
    detail: str | None
    created_at: datetime


class CancellationBurst(BaseModel):
    actor_id: int | None
    actor_email: str | None
    cancellations: int
    last_cancelled_at: datetime


class SuspiciousActivityOut(BaseModel):
    window_hours: int
    failed_login_bursts: list[FailedLoginBurst]
    large_stock_adjustments: list[LargeStockAdjustment]
    cancellation_bursts: list[CancellationBurst]
    total_alerts: int


class AdminOverviewOut(BaseModel):
    pending_verifications: int
    needs_review_verifications: int
    unresolved_complaints: int
    escalated_complaints: int
    suspended_businesses: int
    suspicious_alerts_24h: int
    verification_queue_link: str = "/admin/verification"
    complaints_link: str = "/admin/complaints"

from datetime import datetime, timezone
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Path, Query
from sqlalchemy import func, or_, select

from app.controllers.verification import Admin
from app.core.auth import Database
from app.models.complaints import Complaint, ComplaintDecision
from app.models.core import Business
from app.models.governance import AuditLog
from app.services import audit
from app.services.notifications import notify
from app.views.governance import (
    AdminOverviewOut,
    AuditLogOut,
    AuditLogPage,
    BusinessAdminOut,
    SuspendRequest,
    SuspiciousActivityOut,
)

PathID = Annotated[int, Path(gt=0, le=2_147_483_647)]
router = APIRouter(prefix="/admin", tags=["Admin Governance & Audit"])


@router.get("/overview", response_model=AdminOverviewOut)
def admin_overview(session: Database, admin: Admin):
    pending_verifications = session.scalar(
        select(func.count())
        .select_from(Business)
        .where(Business.role != "admin", Business.verification_status == "pending")
    )
    needs_review_verifications = session.scalar(
        select(func.count())
        .select_from(Business)
        .where(Business.role != "admin", Business.verification_status == "needs_review")
    )
    unresolved_complaints = session.scalar(
        select(func.count())
        .select_from(Complaint)
        .where(Complaint.status != "resolved")
    )
    escalated_complaints = session.scalar(
        select(func.count())
        .select_from(Complaint)
        .where(
            Complaint.status != "resolved",
            Complaint.decisions.any(ComplaintDecision.status == "escalated"),
        )
    )
    suspended_businesses = session.scalar(
        select(func.count())
        .select_from(Business)
        .where(Business.suspended.is_(True))
    )
    report = audit.suspicious_activity_report(session, hours=24)
    return AdminOverviewOut(
        pending_verifications=int(pending_verifications or 0),
        needs_review_verifications=int(needs_review_verifications or 0),
        unresolved_complaints=int(unresolved_complaints or 0),
        escalated_complaints=int(escalated_complaints or 0),
        suspended_businesses=int(suspended_businesses or 0),
        suspicious_alerts_24h=report["total_alerts"],
    )


@router.get("/businesses", response_model=list[BusinessAdminOut])
def list_businesses(
    session: Database,
    admin: Admin,
    search: Annotated[str | None, Query(max_length=120)] = None,
    role: Literal["retailer", "supplier", "admin", "agent"] | None = None,
    verification_status: Literal["pending", "needs_review", "approved", "rejected"] | None = None,
    suspended: bool | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
):
    query = select(Business)
    if search and search.strip():
        term = search.strip()
        query = query.where(
            or_(
                Business.name.icontains(term, autoescape=True),
                Business.email.icontains(term, autoescape=True),
                Business.phone.icontains(term, autoescape=True),
            )
        )
    if role is not None:
        query = query.where(Business.role == role)
    if verification_status is not None:
        query = query.where(Business.verification_status == verification_status)
    if suspended is not None:
        query = query.where(Business.suspended.is_(suspended))

    rows = session.scalars(
        query.order_by(Business.created_at.desc(), Business.id.desc())
        .offset(offset)
        .limit(limit)
    ).all()
    return [BusinessAdminOut.model_validate(row) for row in rows]


@router.post("/businesses/{business_id}/suspend", response_model=BusinessAdminOut)
def suspend_business(business_id: PathID, data: SuspendRequest, session: Database, admin: Admin):
    business = session.scalar(
        select(Business).where(Business.id == business_id).with_for_update()
    )
    if business is None:
        raise HTTPException(404, "Business account not found.")
    if business.role == "admin" or business.id == admin.id:
        raise HTTPException(409, "Administrator accounts cannot be suspended.")
    if business.suspended:
        raise HTTPException(409, "Business account is already suspended.")

    before = {"suspended": business.suspended, "suspended_reason": business.suspended_reason}
    business.suspended = True
    business.suspended_reason = data.reason
    business.suspended_at = datetime.now(timezone.utc)
    audit.record(
        session,
        actor=admin,
        action="account_suspended",
        record_type="business",
        record_id=business.id,
        before=before,
        after={"suspended": True, "suspended_reason": data.reason},
        detail=data.reason,
    )
    notify(
        session,
        business_id=business.id,
        category="account_security",
        title="Account suspended",
        body=f"Your account has been suspended by an administrator: {data.reason}",
        related_type="business",
        related_id=business.id,
    )
    session.commit()
    return BusinessAdminOut.model_validate(business)


@router.post("/businesses/{business_id}/reactivate", response_model=BusinessAdminOut)
def reactivate_business(business_id: PathID, session: Database, admin: Admin):
    business = session.scalar(
        select(Business).where(Business.id == business_id).with_for_update()
    )
    if business is None:
        raise HTTPException(404, "Business account not found.")
    if not business.suspended:
        raise HTTPException(409, "Business account is not suspended.")

    before = {"suspended": business.suspended, "suspended_reason": business.suspended_reason}
    business.suspended = False
    business.suspended_reason = None
    business.suspended_at = None
    audit.record(
        session,
        actor=admin,
        action="account_reactivated",
        record_type="business",
        record_id=business.id,
        before=before,
        after={"suspended": False, "suspended_reason": None},
        detail="Account reactivated by administrator",
    )
    notify(
        session,
        business_id=business.id,
        category="account_security",
        title="Account reactivated",
        body="Your LenDen business account has been reactivated by an administrator.",
        related_type="business",
        related_id=business.id,
    )
    session.commit()
    return BusinessAdminOut.model_validate(business)


@router.get("/audit-logs", response_model=AuditLogPage)
def list_audit_logs(
    session: Database,
    admin: Admin,
    actor_id: Annotated[int | None, Query(gt=0)] = None,
    action: Annotated[str | None, Query(max_length=64)] = None,
    record_type: Annotated[str | None, Query(max_length=48)] = None,
    record_id: Annotated[str | None, Query(max_length=64)] = None,
    date_from: datetime | None = None,
    date_to: datetime | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
):
    query = select(AuditLog)
    if actor_id is not None:
        query = query.where(AuditLog.actor_id == actor_id)
    if action:
        query = query.where(AuditLog.action == action.strip())
    if record_type:
        query = query.where(AuditLog.record_type == record_type.strip())
    if record_id:
        query = query.where(AuditLog.record_id == record_id.strip())
    if date_from is not None:
        query = query.where(AuditLog.created_at >= date_from)
    if date_to is not None:
        query = query.where(AuditLog.created_at <= date_to)

    total = session.scalar(select(func.count()).select_from(query.subquery()))
    rows = session.scalars(
        query.order_by(AuditLog.created_at.desc(), AuditLog.id.desc())
        .offset(offset)
        .limit(limit)
    ).all()
    return AuditLogPage(
        items=[AuditLogOut.model_validate(row) for row in rows],
        total=int(total or 0),
    )


@router.get("/suspicious-activity", response_model=SuspiciousActivityOut)
def suspicious_activity(
    session: Database,
    admin: Admin,
    hours: Annotated[int, Query(ge=1, le=168)] = 24,
):
    return audit.suspicious_activity_report(session, hours=hours)

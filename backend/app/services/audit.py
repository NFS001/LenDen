from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core import db
from app.models.core import Business
from app.models.governance import AuditLog


def _json_safe(value: Any) -> Any:
    if value is None or isinstance(value, (bool, int, float, str)):
        return value
    if isinstance(value, Decimal):
        return str(value)
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    if isinstance(value, UUID):
        return str(value)
    if isinstance(value, dict):
        return {str(k): _json_safe(v) for k, v in value.items()}
    if isinstance(value, (list, tuple, set)):
        return [_json_safe(v) for v in value]
    return str(value)


def record(
    session: Session,
    *,
    action: str,
    record_type: str,
    record_id: str | int | None = None,
    actor: Business | None = None,
    actor_id: int | None = None,
    actor_email: str | None = None,
    actor_role: str | None = None,
    before: dict[str, Any] | None = None,
    after: dict[str, Any] | None = None,
    detail: str | None = None,
) -> AuditLog:
    resolved_id = actor.id if actor is not None else actor_id or session.info.get("actor_id")
    resolved_email = actor.email if actor is not None else actor_email
    resolved_role = actor.role if actor is not None else actor_role
    if resolved_id is not None and (resolved_email is None or resolved_role is None):
        owner = session.get(Business, resolved_id)
        if owner is not None:
            resolved_email = resolved_email or owner.email
            resolved_role = resolved_role or owner.role

    entry = AuditLog(
        actor_id=resolved_id,
        actor_email=resolved_email[:254] if resolved_email else None,
        actor_role=resolved_role[:16] if resolved_role else None,
        action=action[:64],
        record_type=record_type[:48],
        record_id=str(record_id)[:64] if record_id is not None else None,
        before_values=_json_safe(before) if before is not None else None,
        after_values=_json_safe(after) if after is not None else None,
        detail=detail[:400] if detail else None,
    )
    session.add(entry)
    session.flush()
    return entry


def record_failed_login(email: str, reason: str = "Invalid credentials") -> None:
    normalised = email.strip().lower()[:254]
    try:
        with Session(db.get_engine()) as log_session, log_session.begin():
            biz = log_session.scalar(select(Business).where(Business.email == normalised))
            record(
                log_session,
                action="login_failed",
                record_type="auth",
                record_id=biz.id if biz else None,
                actor_id=biz.id if biz else None,
                actor_email=normalised,
                actor_role=biz.role if biz else None,
                detail=reason,
            )
    except Exception:
        # Never mask an auth failure due to audit logging errors.
        pass


def suspicious_activity_report(
    session: Session,
    *,
    hours: int = 24,
    failed_login_threshold: int = 5,
    large_stock_threshold: float = 100.0,
    cancellation_threshold: int = 3,
) -> dict[str, Any]:
    since = datetime.now(timezone.utc) - timedelta(hours=hours)

    failed_rows = session.execute(
        select(
            AuditLog.actor_id,
            AuditLog.actor_email,
            func.count(AuditLog.id).label("attempts"),
            func.max(AuditLog.created_at).label("last_attempt_at"),
        )
        .where(AuditLog.action == "login_failed", AuditLog.created_at >= since)
        .group_by(AuditLog.actor_id, AuditLog.actor_email)
        .having(func.count(AuditLog.id) >= failed_login_threshold)
        .order_by(func.count(AuditLog.id).desc())
    ).all()
    failed_login_bursts = [
        {
            "actor_id": row.actor_id,
            "actor_email": row.actor_email,
            "attempts": int(row.attempts),
            "last_attempt_at": row.last_attempt_at,
        }
        for row in failed_rows
    ]

    stock_rows = session.scalars(
        select(AuditLog)
        .where(
            AuditLog.action.in_(("stock_adjusted", "supplier_stock_updated")),
            AuditLog.created_at >= since,
        )
        .order_by(AuditLog.created_at.desc(), AuditLog.id.desc())
        .limit(200)
    ).all()
    large_stock_adjustments = []
    for row in stock_rows:
        delta = 0.0
        if row.after_values and "delta" in row.after_values:
            try:
                delta = abs(float(row.after_values["delta"]))
            except (TypeError, ValueError):
                delta = 0.0
        elif row.before_values and row.after_values:
            for key in ("quantity", "available_packs"):
                if key in row.before_values and key in row.after_values:
                    try:
                        delta = abs(float(row.after_values[key]) - float(row.before_values[key]))
                    except (TypeError, ValueError):
                        delta = 0.0
                    break
        if delta >= large_stock_threshold:
            large_stock_adjustments.append(
                {
                    "audit_id": row.id,
                    "actor_id": row.actor_id,
                    "actor_email": row.actor_email,
                    "action": row.action,
                    "record_id": row.record_id,
                    "delta": delta,
                    "detail": row.detail,
                    "created_at": row.created_at,
                }
            )

    cancel_rows = session.execute(
        select(
            AuditLog.actor_id,
            AuditLog.actor_email,
            func.count(AuditLog.id).label("cancellations"),
            func.max(AuditLog.created_at).label("last_cancelled_at"),
        )
        .where(AuditLog.action == "order_cancelled", AuditLog.created_at >= since)
        .group_by(AuditLog.actor_id, AuditLog.actor_email)
        .having(func.count(AuditLog.id) >= cancellation_threshold)
        .order_by(func.count(AuditLog.id).desc())
    ).all()
    cancellation_bursts = [
        {
            "actor_id": row.actor_id,
            "actor_email": row.actor_email,
            "cancellations": int(row.cancellations),
            "last_cancelled_at": row.last_cancelled_at,
        }
        for row in cancel_rows
    ]

    total_alerts = (
        len(failed_login_bursts) + len(large_stock_adjustments) + len(cancellation_bursts)
    )
    return {
        "window_hours": hours,
        "failed_login_bursts": failed_login_bursts,
        "large_stock_adjustments": large_stock_adjustments,
        "cancellation_bursts": cancellation_bursts,
        "total_alerts": total_alerts,
    }

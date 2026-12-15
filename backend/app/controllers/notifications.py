from datetime import datetime, timezone
from typing import Annotated

from fastapi import APIRouter, HTTPException, Path, Query
from sqlalchemy import func, select, update
from sqlalchemy.dialects.postgresql import insert

from app.core.auth import Account, Database
from app.models.governance import Notification, NotificationPreference
from app.services.notifications import get_preferences, scan_payment_deadlines
from app.views.governance import (
    NotificationCategory,
    NotificationOut,
    NotificationPage,
    NotificationPreferenceItem,
    NotificationPreferencesUpdate,
    UnreadCountOut,
)

PathID = Annotated[int, Path(gt=0, le=2_147_483_647)]
router = APIRouter(prefix="/notifications", tags=["Notifications"])


@router.get("", response_model=NotificationPage)
def list_notifications(
    session: Database,
    account: Account,
    unread_only: bool = False,
    category: NotificationCategory | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
):
    base = select(Notification).where(Notification.business_id == account.id)
    if unread_only:
        base = base.where(Notification.read_at.is_(None))
    if category is not None:
        base = base.where(Notification.category == category)

    total = session.scalar(select(func.count()).select_from(base.subquery()))
    unread_count = session.scalar(
        select(func.count())
        .select_from(Notification)
        .where(Notification.business_id == account.id, Notification.read_at.is_(None))
    )
    items = session.scalars(
        base.order_by(Notification.created_at.desc(), Notification.id.desc())
        .offset(offset)
        .limit(limit)
    ).all()
    return NotificationPage(
        items=[NotificationOut.model_validate(item) for item in items],
        total=int(total or 0),
        unread_count=int(unread_count or 0),
    )


@router.get("/unread-count", response_model=UnreadCountOut)
def unread_count(session: Database, account: Account):
    count = session.scalar(
        select(func.count())
        .select_from(Notification)
        .where(Notification.business_id == account.id, Notification.read_at.is_(None))
    )
    return UnreadCountOut(unread_count=int(count or 0))


@router.post("/{notification_id}/read", response_model=NotificationOut)
def mark_read(notification_id: PathID, session: Database, account: Account):
    item = session.scalar(
        select(Notification).where(
            Notification.id == notification_id,
            Notification.business_id == account.id,
        )
    )
    if item is None:
        raise HTTPException(404, "Notification not found.")
    if item.read_at is None:
        item.read_at = datetime.now(timezone.utc)
        session.commit()
    return NotificationOut.model_validate(item)


@router.post("/read-all")
def mark_all_read(session: Database, account: Account):
    now = datetime.now(timezone.utc)
    result = session.execute(
        update(Notification)
        .where(Notification.business_id == account.id, Notification.read_at.is_(None))
        .values(read_at=now)
    )
    session.commit()
    return {"updated": int(result.rowcount or 0)}


@router.get("/preferences", response_model=list[NotificationPreferenceItem])
def read_preferences(session: Database, account: Account):
    return get_preferences(session, account.id)


@router.put("/preferences", response_model=list[NotificationPreferenceItem])
def update_preferences(data: NotificationPreferencesUpdate, session: Database, account: Account):
    now = datetime.now(timezone.utc)
    for item in data.preferences:
        stmt = insert(NotificationPreference).values(
            business_id=account.id,
            category=item.category,
            in_app_enabled=item.in_app_enabled,
            email_enabled=item.email_enabled,
            updated_at=now,
        )
        session.execute(
            stmt.on_conflict_do_update(
                constraint="uq_notification_pref_business_category",
                set_={
                    "in_app_enabled": item.in_app_enabled,
                    "email_enabled": item.email_enabled,
                    "updated_at": now,
                },
            )
        )
    session.commit()
    return get_preferences(session, account.id)


@router.post("/scan-deadlines")
def check_deadlines(session: Database, account: Account, days_ahead: Annotated[int, Query(ge=0, le=30)] = 3):
    target_id = None if account.role == "admin" else account.id
    created = scan_payment_deadlines(session, business_id=target_id, days_ahead=days_ahead)
    session.commit()
    return {"created": created}

from datetime import date, datetime, timedelta, timezone
from email.message import EmailMessage
import logging
import os
import smtplib

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.core import Business
from app.models.governance import NOTIFICATION_CATEGORIES, Notification, NotificationPreference
from app.models.invoicing import Invoice

logger = logging.getLogger(__name__)


def _send_email_best_effort(to_email: str, subject: str, body: str) -> None:
    host = os.environ.get("SMTP_HOST", "").strip()
    if not host:
        return
    port = int(os.environ.get("SMTP_PORT", "587"))
    sender = os.environ.get("SMTP_FROM", "noreply@lenden.invalid").strip()
    user = os.environ.get("SMTP_USER", "").strip()
    password = os.environ.get("SMTP_PASSWORD", "").strip()

    msg = EmailMessage()
    msg["From"] = sender
    msg["To"] = to_email
    msg["Subject"] = f"[LenDen] {subject}"
    msg.set_content(body)

    try:
        with smtplib.SMTP(host, port, timeout=5) as server:
            if os.environ.get("SMTP_TLS", "true").lower() == "true":
                server.starttls()
            if user and password:
                server.login(user, password)
            server.send_message(msg)
    except Exception:
        logger.warning("Optional SMTP notification failed for %s", to_email, exc_info=True)


def get_preferences(session: Session, business_id: int) -> list[dict]:
    rows = {
        pref.category: pref
        for pref in session.scalars(
            select(NotificationPreference).where(NotificationPreference.business_id == business_id)
        ).all()
    }
    return [
        {
            "category": cat,
            "in_app_enabled": rows[cat].in_app_enabled if cat in rows else True,
            "email_enabled": rows[cat].email_enabled if cat in rows else False,
        }
        for cat in NOTIFICATION_CATEGORIES
    ]


def notify(
    session: Session,
    *,
    business_id: int,
    category: str,
    title: str,
    body: str,
    link: str | None = None,
    related_type: str | None = None,
    related_id: str | int | None = None,
) -> Notification | None:
    if category not in NOTIFICATION_CATEGORIES:
        category = "system"
    try:
        with session.begin_nested():
            pref = session.scalar(
                select(NotificationPreference).where(
                    NotificationPreference.business_id == business_id,
                    NotificationPreference.category == category,
                )
            )
            in_app = pref.in_app_enabled if pref is not None else True
            email_on = pref.email_enabled if pref is not None else False

            created: Notification | None = None
            if in_app:
                created = Notification(
                    business_id=business_id,
                    category=category,
                    title=title[:160],
                    body=body[:600],
                    link=link[:255] if link else None,
                    related_type=related_type[:40] if related_type else None,
                    related_id=str(related_id)[:64] if related_id is not None else None,
                )
                session.add(created)
                session.flush()

            if email_on:
                biz = session.get(Business, business_id)
                if biz is not None and biz.email:
                    _send_email_best_effort(biz.email, title, body)
            return created
    except Exception:
        logger.warning("Failed to create notification for business %s", business_id, exc_info=True)
        return None


def scan_payment_deadlines(
    session: Session,
    *,
    business_id: int | None = None,
    days_ahead: int = 3,
    as_of: date | None = None,
) -> int:
    today = as_of or datetime.now(timezone.utc).date()
    cutoff = today + timedelta(days=days_ahead)
    query = select(Invoice).where(
        Invoice.status.in_(("unpaid", "partially_paid")),
        Invoice.due_date.is_not(None),
        Invoice.due_date <= cutoff,
    )
    if business_id is not None:
        query = query.where(Invoice.retailer_id == business_id)

    invoices = session.scalars(query.order_by(Invoice.due_date, Invoice.id)).all()
    created_count = 0
    for inv in invoices:
        existing = session.scalar(
            select(Notification.id).where(
                Notification.business_id == inv.retailer_id,
                Notification.category == "payment_deadline",
                Notification.related_type == "invoice",
                Notification.related_id == str(inv.id),
                Notification.read_at.is_(None),
            ).limit(1)
        )
        if existing is not None:
            continue
        remaining = max(0, inv.net_total - inv.paid_amount)
        overdue = inv.due_date < today
        title = (
            f"Invoice {inv.invoice_number} is overdue"
            if overdue
            else f"Payment deadline approaching for {inv.invoice_number}"
        )
        body = (
            f"Invoice {inv.invoice_number} (BDT {remaining:.2f} remaining) "
            f"{'was due' if overdue else 'is due'} on {inv.due_date.isoformat()}."
        )
        created = notify(
            session,
            business_id=inv.retailer_id,
            category="payment_deadline",
            title=title,
            body=body,
            link=f"/invoices/{inv.id}",
            related_type="invoice",
            related_id=inv.id,
        )
        if created is not None:
            created_count += 1
    return created_count

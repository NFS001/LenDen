from datetime import datetime, timedelta, timezone
from decimal import Decimal
from uuid import uuid4

from httpx import Headers
import pytest
from sqlalchemy import delete, select, update
from sqlalchemy.exc import InternalError
from sqlalchemy.orm import Session

from app.core.auth import password_hasher
from app.models.core import Business, Order, Product
from app.models.governance import AuditLog, Notification
from app.models.inventory import StockBalance
from app.models.invoicing import Invoice
from app.services.fulfilment import record_delivery_stage
from app.services.notifications import notify
from app.services.orders import owned_order


def login_headers(client, email, password):
    resp = client.post("/auth/login", json={"email": email, "password": password})
    assert resp.status_code == 200, resp.text
    return Headers({"Authorization": f"Bearer {resp.json()['access_token']}"})


def create_admin(engine, password, email="gov-admin@demo.lenden.invalid"):
    with Session(engine) as db, db.begin():
        admin = Business(
            name="LenDen Admin",
            email=email,
            password_hash=password_hasher.hash(password),
            role="admin",
            verified=True,
            verification_status="approved",
            registration_mode="demo",
        )
        db.add(admin)
        db.flush()
        return admin.id


def demo_business(engine, alias):
    with Session(engine) as db:
        return db.scalar(select(Business).where(Business.email == f"{alias}@demo.lenden.invalid"))


def test_notifications_preferences_and_cross_cutting_hooks(demo):
    client, engine, password = demo
    ra = login_headers(client, "retailer-a@demo.lenden.invalid", password)
    sa = login_headers(client, "supplier-a@demo.lenden.invalid", password)

    # Default preferences include all 8 categories
    prefs = client.get("/notifications/preferences", headers=sa)
    assert prefs.status_code == 200
    assert len(prefs.json()) == 8
    assert all(p["in_app_enabled"] is True and p["email_enabled"] is False for p in prefs.json())

    # Place an order -> supplier-a gets an order_update notification
    with Session(engine) as db:
        lime = db.scalar(select(Product).where(Product.sku == "DEMO-LIME"))
    order_resp = client.post(
        "/retailer/orders",
        headers=ra,
        json={"request_id": str(uuid4()), "items": [{"product_id": lime.id, "quantity": 2}]},
    )
    assert order_resp.status_code == 201, order_resp.text
    order = order_resp.json()[0]

    sup_notifs = client.get("/notifications", headers=sa, params={"category": "order_update"})
    assert sup_notifs.status_code == 200
    assert sup_notifs.json()["unread_count"] >= 1
    first_id = sup_notifs.json()["items"][0]["id"]

    # Retailer cannot mark supplier's notification as read -> 404
    assert client.post(f"/notifications/{first_id}/read", headers=ra).status_code == 404

    # Supplier marks one read, then read-all
    marked = client.post(f"/notifications/{first_id}/read", headers=sa)
    assert marked.status_code == 200 and marked.json()["read_at"] is not None
    assert client.post("/notifications/read-all", headers=sa).status_code == 200
    assert client.get("/notifications/unread-count", headers=sa).json()["unread_count"] == 0

    # Disable order_update in-app notifications for supplier-a
    upd = client.put(
        "/notifications/preferences",
        headers=sa,
        json={"preferences": [{"category": "order_update", "in_app_enabled": False, "email_enabled": False}]},
    )
    assert upd.status_code == 200
    order2 = client.post(
        "/retailer/orders",
        headers=ra,
        json={"request_id": str(uuid4()), "items": [{"product_id": lime.id, "quantity": 2}]},
    )
    assert order2.status_code == 201
    assert client.get("/notifications/unread-count", headers=sa).json()["unread_count"] == 0

    # Fulfilment & delivery stage -> retailer-a receives order_update and delivery_progress
    delivery_date = (datetime.now(timezone.utc) + timedelta(days=2)).date().isoformat()
    fulfil_resp = client.post(
        f"/supplier/orders/{order['id']}/fulfilment",
        headers=sa,
        json={"expected_delivery": delivery_date, "items": [{"item_id": order["items"][0]["id"], "confirmed_packs": 2}]},
    )
    assert fulfil_resp.status_code == 200
    with Session(engine) as db, db.begin():
        sup_obj = demo_business(engine, "supplier-a")
        locked = owned_order(db, sup_obj, order["id"], lock=True)
        record_delivery_stage(db, sup_obj, locked, "on_route")

    ret_notifs = client.get("/notifications", headers=ra, params={"unread_only": True}).json()
    categories = {n["category"] for n in ret_notifs["items"]}
    assert "order_update" in categories
    assert "delivery_progress" in categories

    # Low stock alert on inventory sale
    ret_a = demo_business(engine, "retailer-a")
    created_item = client.post(
        "/inventory/items", headers=ra, json={"name": "Demo Sugar", "unit": "kg"}
    ).json()
    client.post(
        f"/inventory/items/{created_item['item_id']}/external-purchases",
        headers=ra,
        json={"quantity": 10},
    )
    client.post(
        f"/inventory/items/{created_item['item_id']}/sales",
        headers=ra,
        json={"quantity": 7},
    )
    low_stock = client.get("/notifications", headers=ra, params={"category": "low_stock"}).json()
    assert low_stock["total"] >= 1

    # Payment deadline scanner
    with Session(engine) as db, db.begin():
        sup_a = demo_business(engine, "supplier-a")
        db.add(
            Invoice(
                invoice_number="INV-DEADLINE-1",
                supplier_order_id=order["id"],
                retailer_id=ret_a.id,
                supplier_id=sup_a.id,
                retailer_name=ret_a.name,
                supplier_name=sup_a.name,
                gross_amount=Decimal("240.00"),
                discount_amount=Decimal("0.00"),
                subtotal_amount=Decimal("240.00"),
                net_total=Decimal("240.00"),
                due_date=(datetime.now(timezone.utc) + timedelta(days=1)).date(),
            )
        )
    scan1 = client.post("/notifications/scan-deadlines", headers=ra)
    assert scan1.status_code == 200 and scan1.json()["created"] == 1
    # Deduplicated on immediate repeat
    scan2 = client.post("/notifications/scan-deadlines", headers=ra)
    assert scan2.status_code == 200 and scan2.json()["created"] == 0


def test_notify_savepoint_isolation(demo):
    _, engine, _ = demo
    with Session(engine) as db, db.begin():
        # Non-existent business_id violates FK inside savepoint, but outer transaction commits
        res = notify(
            db,
            business_id=999_999_999,
            category="system",
            title="Broken",
            body="Should roll back savepoint only",
        )
        assert res is None
        db.add(
            AuditLog(
                action="after_failed_notify",
                record_type="system",
                detail="Outer transaction survived",
            )
        )
    with Session(engine) as db:
        assert db.scalar(select(AuditLog).where(AuditLog.action == "after_failed_notify")) is not None


def test_audit_log_append_only_trigger_and_filters(demo):
    client, engine, password = demo
    create_admin(engine, password)
    admin_headers = login_headers(client, "gov-admin@demo.lenden.invalid", password)
    sa = login_headers(client, "supplier-a@demo.lenden.invalid", password)

    with Session(engine) as db:
        lime = db.scalar(select(Product).where(Product.sku == "DEMO-LIME"))
    assert client.patch(
        f"/supplier/products/{lime.id}/stock", headers=sa, json={"available_packs": 95}
    ).status_code == 200

    logs = client.get(
        "/admin/audit-logs",
        headers=admin_headers,
        params={"action": "supplier_stock_updated", "record_type": "product"},
    )
    assert logs.status_code == 200
    assert logs.json()["total"] >= 1
    entry_id = logs.json()["items"][0]["id"]

    # PostgreSQL trigger blocks UPDATE and DELETE on audit_log
    with Session(engine) as db:
        with pytest.raises(InternalError):
            db.execute(update(AuditLog).where(AuditLog.id == entry_id).values(detail="tampered"))
        db.rollback()
        with pytest.raises(InternalError):
            db.execute(delete(AuditLog).where(AuditLog.id == entry_id))
        db.rollback()


def test_admin_suspension_reactivation_and_access_control(demo):
    client, engine, password = demo
    create_admin(engine, password)
    admin_headers = login_headers(client, "gov-admin@demo.lenden.invalid", password)
    ra = login_headers(client, "retailer-a@demo.lenden.invalid", password)
    ret_a = demo_business(engine, "retailer-a")

    # Non-admin blocked from /admin/*
    assert client.get("/admin/businesses", headers=ra).status_code == 403
    assert client.get("/admin/audit-logs", headers=ra).status_code == 403
    assert client.get("/admin/suspicious-activity", headers=ra).status_code == 403
    assert client.get("/admin/overview", headers=ra).status_code == 403

    # Search businesses
    search = client.get("/admin/businesses", headers=admin_headers, params={"search": "Corner Shop"})
    assert search.status_code == 200
    assert any(b["id"] == ret_a.id for b in search.json())

    # Suspend retailer-a
    susp = client.post(
        f"/admin/businesses/{ret_a.id}/suspend",
        headers=admin_headers,
        json={"reason": "Suspicious repeated chargebacks"},
    )
    assert susp.status_code == 200 and susp.json()["suspended"] is True

    # Existing token and new login both blocked with 403
    assert client.get("/catalogue/products", headers=ra).status_code == 403
    assert client.post(
        "/auth/login",
        json={"email": "retailer-a@demo.lenden.invalid", "password": password},
    ).status_code == 403
    # Wrong password still returns 401
    assert client.post(
        "/auth/login",
        json={"email": "retailer-a@demo.lenden.invalid", "password": "wrong-password"},
    ).status_code == 401

    # Reactivate retailer-a
    react = client.post(f"/admin/businesses/{ret_a.id}/reactivate", headers=admin_headers)
    assert react.status_code == 200 and react.json()["suspended"] is False
    assert client.get("/catalogue/products", headers=ra).status_code == 200


def test_suspicious_activity_report_rules(demo):
    client, engine, password = demo
    create_admin(engine, password)
    admin_headers = login_headers(client, "gov-admin@demo.lenden.invalid", password)
    ra = login_headers(client, "retailer-a@demo.lenden.invalid", password)
    sa = login_headers(client, "supplier-a@demo.lenden.invalid", password)

    # 1) 5 failed logins for retailer-b
    for _ in range(5):
        resp = client.post(
            "/auth/login",
            json={"email": "retailer-b@demo.lenden.invalid", "password": "bad-password-123"},
        )
        assert resp.status_code == 401

    # 2) Large stock adjustment (>= 100 packs)
    with Session(engine) as db:
        lime = db.scalar(select(Product).where(Product.sku == "DEMO-LIME"))
    assert client.patch(
        f"/supplier/products/{lime.id}/stock", headers=sa, json={"available_packs": 250}
    ).status_code == 200

    # 3) 3 order cancellations by retailer-a
    for _ in range(3):
        created = client.post(
            "/retailer/orders",
            headers=ra,
            json={"request_id": str(uuid4()), "items": [{"product_id": lime.id, "quantity": 2}]},
        ).json()[0]
        assert client.post(f"/retailer/orders/{created['id']}/cancel", headers=ra).status_code == 200

    report = client.get("/admin/suspicious-activity", headers=admin_headers)
    assert report.status_code == 200
    body = report.json()
    assert any(b["actor_email"] == "retailer-b@demo.lenden.invalid" and b["attempts"] >= 5 for b in body["failed_login_bursts"])
    assert any(adj["delta"] >= 100 for adj in body["large_stock_adjustments"])
    assert any(c["actor_email"] == "retailer-a@demo.lenden.invalid" and c["cancellations"] >= 3 for c in body["cancellation_bursts"])
    assert body["total_alerts"] >= 3

    overview = client.get("/admin/overview", headers=admin_headers)
    assert overview.status_code == 200
    assert overview.json()["suspicious_alerts_24h"] >= 3

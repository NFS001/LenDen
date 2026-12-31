from datetime import datetime, timedelta, timezone
from uuid import uuid4

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.models.verification import IdentityReceipt
from app.models.core import Business
from app.services.identity import expire_receipts
from test_feature1_verification import create_admin, login_headers, register_account, upload_doc, verify_phone
from test_workflows import fulfil, login, product


def test_fresh_registration_to_multi_supplier_replacement(demo, monkeypatch):
    client, engine, _ = demo
    assert register_account(client).status_code == 201
    buyer = login_headers(client, "fresh.mart@example.com", "StrongPassword123!")
    assert client.get("/catalogue/products", headers=buyer).status_code == 403
    verify_phone(client, buyer, demo_identity=False)
    assert upload_doc(client, buyer).status_code == 201
    for outcome in ("provider_unavailable", "face_mismatch", "success"):
        assert client.post("/verification/submit", headers=buyer).status_code == 409
        from test_feature1_verification import SCAN
        receipt = client.post("/verification/identity/demo/" + outcome, headers=buyer,
                              json=SCAN if outcome=="success" else None)
        assert receipt.status_code == 201
        assert receipt.json()["label"] == "Demo verification"
    with Session(engine) as db, db.begin():
        db.execute(update(IdentityReceipt).values(expires_at=datetime.now(timezone.utc) - timedelta(days=1)))
        expire_receipts(db)
        assert db.scalar(select(IdentityReceipt.id)) is None
    assert client.post("/verification/submit", headers=buyer).json()["verification_status"] == "needs_review"
    from test_feature1_verification import admin_verifies
    assert admin_verifies(demo, buyer).status_code == 200
    with monkeypatch.context() as prod:
        prod.setenv("LENDEN_ENV", "production")
        assert client.get("/verification/status", headers=buyer).status_code == 401

    # A retailer supplies the entrance, and each supplier receives its own order.
    pin = {"latitude": 23.813, "longitude": 90.36}
    assert client.put("/retailer/shop-entrance", headers=buyer, json=pin).status_code == 200
    supplier = login(demo, "supplier-a")
    lime = product(demo, "DEMO-LIME")
    rice = product(demo, "DEMO-RICE")
    checkout = {"request_id": str(uuid4()), "items": [
        {"product_id": lime.id, "quantity": 2}, {"product_id": rice.id, "quantity": 3}]}
    orders = client.post("/retailer/orders", headers=buyer, json=checkout).json()
    assert len({o["supplier_id"] for o in orders}) == 2
    order = next(o for o in orders if o["supplier_id"] == lime.supplier_id)
    order = fulfil(demo, supplier, order, 2).json()
    plan = client.post("/supplier/delivery-plans", headers=supplier, json={
        "driver_id": 1, "delivery_date": order["expected_delivery"], "area": "Mirpur",
        "capacity_packs": 2,
        "stops": [{"order_id": order["id"], **pin}]})
    assert plan.status_code == 201, plan.text
    assert plan.json()["stops"][0]["latitude"] == pin["latitude"]
    from test_workflows import driver_login
    driver = driver_login(demo)
    delivery = f"/driver/orders/{order['id']}/delivery"
    for stage in ("on_route", "arrived"):
        assert client.put(delivery + "/status", headers=driver, json={"stage": stage}).status_code == 200
    line = order["items"][0]["id"]
    assert client.put(delivery + "/proof", headers=driver, json={"otp": client.post(f"/retailer/orders/{order['id']}/delivery/otp", headers=buyer).json()["code"], "recipient": "Demo proprietor",
        "quantities": [{"line_id": line, "product_id": lime.id, "units": 20}]}).status_code == 200
    path = f"/retailer/order-lines/{line}/receipt"
    received = {"product_id": lime.id, "units": 20}
    receipt = client.post(path, headers=buyer, json=received).json()
    assert client.post(path, headers=buyer, json=received).json() == receipt
    case = client.post(f"/orders/{order['id']}/complaints", headers=buyer,
                       json={"description": "Four missing and one leaking", "order_line_id": str(line)})
    assert case.status_code == 201
    request = {"request_id": str(uuid4()), "receipt_id": receipt["receipt_id"], "quantity": 1,
               "reason": "Leaking bottle", "remedy": "replacement"}
    ret = client.post("/retailer/returns", headers=buyer, json=request).json()["id"]
    assert client.post("/retailer/returns", headers=buyer, json=request).json()["id"] == ret
    assert client.post(f"/supplier/returns/{ret}/decision", headers=supplier,
                       json={"decision": "approve", "reason": "Packaging confirmed"}).status_code == 200
    assert client.post(f"/retailer/returns/{ret}/handover", headers=buyer).status_code == 200
    assert client.post(f"/retailer/returns/{ret}/settlement", headers=buyer,
                       json={"reference": "Demo replacement receipt"}).json()["status"] == "completed"
    assert client.get(f"/inventory/items/{receipt['item_id']}", headers=buyer).json()["quantity"] == 20


def test_external_purchases_and_pack_barcode_scope(demo):
    client = demo[0]
    buyer, other = (login(demo, alias) for alias in ("retailer-a", "retailer-b"))
    item = client.post("/inventory/items", headers=buyer, json={"name": "Local soap"}).json()["item_id"]
    path = f"/inventory/items/{item}"
    assert client.post(path + "/external-purchases", headers=buyer, json={"quantity": 24}).status_code == 201
    for code, units in [("0000111", 1), ("0000222", 12)]:
        saved = client.put(path + "/barcodes", headers=buyer, json={"barcode": code, "units": units})
        assert saved.status_code == 200
        assert client.get("/inventory/barcode", headers=buyer, params={"barcode": code}).json()["units"] == units
        assert client.get("/inventory/barcode", headers=other, params={"barcode": code}).status_code == 404
    assert client.post(path + "/sales", headers=buyer, json={"quantity": 12}).json()["quantity_remaining"] == 12
    alerts = client.get("/inventory/reorder-alerts", headers=buyer).json()
    assert float(next(a for a in alerts if a["item_id"] == item)["suggested_units"]) == 72
    assert client.post(path + "/damage", headers=buyer, json={"quantity": 1}).json()["quantity_remaining"] == 11


def test_staff_confirmation_correction_and_session_revocation(demo):
    client, engine, password = demo
    create_admin(engine, password)
    admin = login(demo, "admin")
    owner = login(demo, "retailer-a")
    with Session(engine) as db, db.begin():
        org = db.scalar(select(Business).filter_by(email="retailer-a@demo.lenden.invalid"))
        org.trade_license_no = "TL-SHARED"
        owner_id = org.id
    employee = register_account(client, invite_code=client.post("/verification/staff/invite", headers=owner).json()["invite_code"], trade_license_no="TL-SHARED")
    assert employee.status_code == 201
    staff_id = employee.json()["id"]
    staff = login_headers(client, "fresh.mart@example.com", "StrongPassword123!")
    verify_phone(client, staff)
    assert upload_doc(client, staff, doc_type="authorization").status_code == 201
    assert client.post("/verification/submit", headers=staff).json()["verification_status"] == "needs_review"
    decision = f"/admin/verification/{staff_id}/decision"
    assert client.post(decision, headers=admin, json={"decision": "approve"}).status_code == 409
    assert client.post(decision, headers=admin, json={"decision": "correct", "document_type": "authorization",
                                                      "reason": "Authorization letter is blurry"}).status_code == 200
    assert client.post("/verification/submit", headers=staff).status_code == 409
    assert upload_doc(client, staff, doc_type="authorization").status_code == 201
    assert client.post("/verification/submit", headers=staff).json()["verification_status"] == "needs_review"
    grant = f"/verification/staff/{staff_id}"
    assert client.put(grant + "?active=true", headers=owner).status_code == 200
    assert client.post(decision, headers=admin, json={"decision": "approve"}).status_code == 200
    item = client.post("/inventory/items", headers=staff, json={"name": "Staff stock"}).json()["item_id"]
    path = f"/inventory/items/{item}"
    assert client.post(path + "/external-purchases", headers=staff, json={"quantity": 8}).status_code == 201
    assert client.put(grant + "?active=false", headers=owner).status_code == 200
    # Revocation invalidates the old token. A fresh login cannot trade while inactive.
    assert client.get(path, headers=staff).status_code == 401
    inactive = login_headers(client, "fresh.mart@example.com", "StrongPassword123!")
    assert client.get(path, headers=inactive).status_code == 403
    assert client.put(grant + "?active=true", headers=owner).status_code == 200
    assert client.get(path, headers=staff).status_code == 401
    history = client.get(path + "/movements", headers=owner).json()
    assert history[0]["actor_id"] == staff_id and history[0]["actor_name"] == "Tariqul Islam"


def test_road_time_matrix_changes_stop_sequence(monkeypatch):
    from types import SimpleNamespace
    from app.services import routing

    first = SimpleNamespace(order_id=1, latitude=23.81, longitude=90.4, priority=False)
    second = SimpleNamespace(order_id=2, latitude=24, longitude=90.4, priority=False)
    plan = SimpleNamespace(start_lat=23.8, start_lng=90.4, stops=[first, second])
    monkeypatch.setattr(routing, "travel_times", lambda _: [[0, 110], [100, 0]])
    routing.optimize(plan)
    assert (second.sequence, plan.routing_method) == (1, "road_times")
    monkeypatch.setattr(routing, "travel_times", lambda _: None)
    routing.optimize(plan)
    assert (first.sequence, plan.routing_method) == (1, "estimated_distance")


def test_pending_supplier_drafts_and_granted_pricing(demo):
    client, engine, password = demo
    create_admin(engine, password)
    proprietor = login(demo, "supplier-a")
    with Session(engine) as db, db.begin():
        org = db.scalar(select(Business).filter_by(email="supplier-a@demo.lenden.invalid"))
        org.trade_license_no = "TL-SUPPLIER"
        owner_id = org.id
    pending = register_account(client, account_type="supplier", tin="123456789012", trade_license_no="TL-DRAFT")
    assert pending.status_code == 201
    draft_owner = login_headers(client, "fresh.mart@example.com", "StrongPassword123!")
    fields = dict(brand_id=product(demo, "DEMO-LIME").brand_id, sku="DRAFT-001", name="Draft soap", category="Soap",
                  pack_label="Box", units_per_pack=12, price_per_pack="10.00", available_packs=24, minimum_packs=1,
                  lead_time_days=1, service_area="Dhaka", active=False)
    assert client.post("/supplier/products", headers=draft_owner, json=fields).status_code == 403
    assert client.post("/supplier/products", headers=draft_owner, json=dict(fields, active=True)).status_code == 403
    assert client.get("/catalogue/products?search=DRAFT-001", headers=login(demo, "retailer-a")).json()["total"] == 0
    member = register_account(client, account_type="supplier", tin="223456789012", trade_license_no="TL-SUPPLIER",
                              email="staff@example.com", phone="01799990001", invite_code=client.post("/verification/staff/invite", headers=proprietor).json()["invite_code"])
    assert member.status_code == 201
    staff_id = member.json()["id"]
    staff = login_headers(client, "staff@example.com", "StrongPassword123!")
    verify_phone(client, staff)
    assert upload_doc(client, staff, doc_type="authorization").status_code == 201
    assert client.post("/verification/submit", headers=staff).json()["verification_status"] == "needs_review"
    grant = f"/verification/staff/{staff_id}?active=true"
    assert client.put(grant, headers=proprietor).status_code == 200
    assert client.post(f"/admin/verification/{staff_id}/decision", headers=login(demo, "admin"),
                       json={"decision": "approve"}).status_code == 200
    assert client.post("/supplier/products", headers=staff, json=fields).status_code == 403
    assert client.put(grant + "&allow_pricing=true", headers=proprietor).status_code == 200
    assert client.post("/supplier/products", headers=staff, json=fields).status_code == 201


def test_production_applicant_cannot_simulate_identity_or_sms(demo, monkeypatch):
    client = demo[0]
    monkeypatch.setenv("LENDEN_ENV", "production")
    assert register_account(client).status_code == 201
    headers = login_headers(client, "fresh.mart@example.com", "StrongPassword123!")
    assert client.post("/verification/identity/demo/success", headers=headers).status_code == 404
    assert client.post("/verification/phone/send-otp", headers=headers).status_code == 503
    assert client.get("/verification/status", headers=headers).json()["identity_passed"] is False


def test_admin_demo_reset_is_scoped_and_repeatable(demo, monkeypatch):
    monkeypatch.setenv("LENDEN_CATALOGUE", "legacy")
    client, engine, password = demo
    create_admin(engine, password)
    admin, retailer = login(demo, "admin"), login(demo, "retailer-a")
    monkeypatch.setenv("DEMO_PASSWORD", password)
    path = "/admin/demo/reset"
    assert client.post(path, headers=retailer).status_code == 403
    from app.models.inventory import StockBalance, StockMovement
    with Session(engine) as session, session.begin():
        item = session.scalar(select(StockBalance).filter_by(sku_id=str(product(demo, "DEMO-LIME").id)))
        item.quantity = 2
        item_id = item.item_id
    for _ in range(2):
        assert client.post(path, headers=admin).status_code == 200
    with Session(engine) as session:
        assert session.get(StockBalance, item_id).quantity == 4
        changes = session.scalars(select(StockMovement).filter_by(item_id=item_id, movement_type="demo_reset")).all()
        assert [m.quantity_change for m in changes] == [2]
    monkeypatch.setenv("LENDEN_ENV", "production")
    assert client.post(path, headers=admin).status_code == 404

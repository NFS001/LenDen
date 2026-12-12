from datetime import datetime, timedelta
from uuid import uuid4

from sqlalchemy.orm import Session
from test_credit_ledger import correction, ledger_row, payment, resolve

from app.models.core import Product
from app.models.invoicing import PaymentRecord
from app.models.ledger import Inspection, LateIncident
from app.services import credit_policy
from scripts.seed_credit import actors, api, dispatch, scenario, statements


def test_bank_time_appeal_preserves_provider_record(demo, monkeypatch):
    client, engine, password = demo
    who = actors(client, engine, password)
    oid, aid = dispatch(client, engine, who, "bank-time")
    statements(client, who, oid, aid, 10, 10, "correct", "accepted")
    facts = ledger_row(client, who, oid)
    boundary = datetime.fromisoformat(facts["original_deadline"])
    recorded = boundary + timedelta(days=2)
    monkeypatch.setattr(credit_policy, "now", lambda: recorded)
    pay = payment(client, who, facts["invoice_id"], "1000", "BANK-DATE").json()
    assert api(client, "GET", "/reputation/me", who["r"])["rating"] == 90
    request = correction(
        client, who, oid, "payment_time", payment_id=pay["id"], payment_at=boundary.isoformat()
    )
    assert api(client, "GET", "/reputation/me", who["r"])["rating"] == 90
    assert resolve(client, who, oid, request).status_code == 200
    assert api(client, "GET", "/reputation/me", who["r"])["rating"] == 100
    with Session(engine) as db:
        assert db.get(PaymentRecord, pay["id"]).confirmed_at == recorded
        assert not db.get(LateIncident, facts["invoice_id"]).active


def test_two_suppliers_ledger_privacy_and_pagination(demo):
    client, engine, password = demo
    one = actors(client, engine, password, "common", "first")
    two = actors(client, engine, password, "common", "second")
    a = scenario(client, engine, one, "first", "partial")
    b = scenario(client, engine, two, "second", "unpaid")
    fa, fb = ledger_row(client, one, a), ledger_row(client, two, b)
    assert fa["invoice_id"] != fb["invoice_id"]
    summary = api(client, "GET", "/ledger?page=2&page_size=1", one["r"])
    assert summary["total"] == 2 and len(summary["items"]) == 1
    assert summary["total_outstanding"] == "1700.00"
    assert summary["outstanding_by_partner"] == {
        str(one["supplier"]): "700.00",
        str(two["supplier"]): "1000.00",
    }
    assert api(client, "GET", f"/ledger?partner_id={one['supplier']}", one["r"])["total"] == 1
    assert api(client, "GET", "/ledger", one["s"])["total_outstanding"] == "700.00"
    assert client.get(f"/invoices/{fb['invoice_id']}", headers=one["s"]).status_code == 404
    assert client.get(f"/ledger/{fb['invoice_id']}", headers=one["s"]).status_code == 404
    assert set(api(client, "GET", f"/supplier/orders/{a}", one["s"])["retailer_reputation"]) == {
        "business_id",
        "business_name",
        "rating",
        "flag",
        "warning",
        "categories",
        "serious_receipt_warning",
    }


def test_multiline_rollback_then_single_incident(demo):
    client, engine, password = demo
    who = actors(client, engine, password)
    from scripts.seed import demo_record

    with Session(engine) as db, db.begin():
        item = db.get(Product, who["product"])
        second = demo_record(
            db,
            Product,
            {"sku": "CREDIT-EXTRA", "supplier_id": item.supplier_id},
            brand_id=item.brand_id,
            name="Second pack",
            category="Credit demo",
            pack_label="1 pack",
            units_per_pack=1,
            price_per_pack=100,
            minimum_packs=1,
            available_packs=99,
            service_area="Dhaka",
            lead_time_days=1,
        ).id
    (order,) = api(
        client,
        "POST",
        "/retailer/orders",
        who["r"],
        {
            "request_id": str(uuid4()),
            "items": [{"product_id": pid, "quantity": 2} for pid in [second, who["product"]]],
        },
    )
    oid = order["id"]
    day = (credit_policy.now().date() + timedelta(days=2)).isoformat()
    api(
        client,
        "POST",
        f"/supplier/orders/{oid}/fulfilment",
        who["s"],
        {
            "expected_delivery": day,
            "items": [{"item_id": i["id"], "confirmed_packs": 2} for i in order["items"]],
        },
    )
    plan = api(
        client,
        "POST",
        "/supplier/delivery-plans",
        who["s"],
        {
            "driver_reference": "Fictional multi",
            "delivery_date": day,
            "area": "Dhaka",
            "capacity_packs": 4,
            "start_lat": 23.8,
            "start_lng": 90.4,
            "stops": [{"order_id": oid, "latitude": 23.79, "longitude": 90.41}],
        },
    )
    assigned = api(
        client, "PUT", f"/admin/orders/{oid}/inspection-agent", who["admin"], {"agent_id": who["agent"]}
    )
    token = api(client, "POST", f"/supplier/delivery-plans/{plan['id']}/driver-access", who["s"])
    from httpx import Headers

    driver = Headers({"Authorization": "Bearer " + token["access_token"]})
    base = f"/driver/orders/{oid}/delivery"
    for stage in ["on_route", "arrived"]:
        api(client, "PUT", base + "/status", driver, {"stage": stage})
    api(
        client,
        "PUT",
        base + "/proof",
        driver,
        {
            "recipient": "Fictional customer",
            "quantities": [
                {"line_id": i["id"], "product_id": i["product_id"], "units": 1} for i in order["items"]
            ],
        },
    )
    lines = [
        {"allocation_id": i["allocation_id"], "delivered": 1, "correct": 1, "observation": "shortage"}
        for i in assigned["lines"]
    ]
    api(
        client,
        "PUT",
        f"/agent/orders/{oid}/inspection",
        who["a"],
        {"present": True, "evidence": "Witness tally", "lines": lines},
    )
    rows = [
        {"allocation_id": i["allocation_id"], "accepted": 1, "reason": "missing"}
        for i in assigned["lines"]
    ]
    receipt = {"evidence": "Signed tally", "lines": [rows[0], dict(rows[1], accepted=3)]}
    path = f"/retailer/orders/{oid}/inspection"
    assert client.put(path, headers=who["r"], json=receipt).status_code == 422
    with Session(engine) as db:
        assert all(line.accepted is None for line in db.get(Inspection, oid).lines)
    assert api(client, "GET", f"/retailer/orders/{oid}/receipts", who["r"]) == []
    assert api(client, "GET", "/ledger", who["r"])["total"] == 0
    api(client, "PUT", path, who["r"], dict(receipt, lines=rows))
    assert ledger_row(client, who, oid)["outstanding"] == "200.00"
    report = api(
        client,
        "POST",
        f"/orders/{oid}/inspection-reports",
        who["r"],
        {"description": "Both products short", "evidence": "Supplier packing note"},
    )
    api(
        client,
        "PUT",
        f"/admin/orders/{oid}/inspection-reports/{report['complaint_id']}",
        who["admin"],
        {"approve": True, "reason": "Two products in one documented short shipment."},
    )
    assert api(client, "GET", "/reputation/me", who["s"])["rating"] == 90


def test_missing_payment_claim_has_no_financial_effect_until_verified(demo):
    client, engine, password = demo
    who = actors(client, engine, password)
    oid = scenario(client, engine, who, "claim", "unpaid")
    before = ledger_row(client, who, oid)
    complaint = api(
        client,
        "POST",
        f"/orders/{oid}/complaints",
        who["r"],
        {"description": "Please review the missing fictional BDT 300 transfer."},
    )
    assert ledger_row(client, who, oid)["verified_paid"] == "0.00"
    cid = complaint["complaint_id"]
    api(
        client,
        "POST",
        f"/complaints/{cid}/decisions",
        who["r"],
        {"status": "escalated", "reason": "Bank statement supplied for review."},
    )
    assert api(client, "GET", f"/admin/complaints/{cid}", who["admin"])["status"] == "escalated"
    verified = api(
        client,
        "POST",
        f"/admin/invoices/{before['invoice_id']}/verified-payments",
        who["admin"],
        {
            "amount": "300.00",
            "reference": "FICTIONAL-CLAIM",
            "evidence": f"Bank statement checked for complaint {cid}.",
        },
    )
    api(
        client,
        "POST",
        f"/admin/complaints/{cid}/resolution",
        who["admin"],
        {"reason": f"Verified payment {verified['id']} credited to this invoice."},
    )
    assert ledger_row(client, who, oid)["outstanding"] == "700.00"


def test_zero_value_never_becomes_late(demo, monkeypatch):
    client, engine, password = demo
    who = actors(client, engine, password)
    oid, aid = dispatch(client, engine, who, "zero-matured", delivered=0)
    statements(client, who, oid, aid, 0, 0, "shortage", "missing")
    facts = ledger_row(client, who, oid)
    after = datetime.fromisoformat(facts["original_deadline"]) + timedelta(days=30)
    monkeypatch.setattr(credit_policy, "now", lambda: after)
    facts = ledger_row(client, who, oid)
    assert (facts["status"], facts["overdue_amount"], facts["historical_late"]) == (
        "paid",
        "0.00",
        False,
    )
    assert api(client, "GET", "/reputation/me", who["r"])["rating"] == 100


def test_split_checkout_and_rejected_substitution_never_bills(demo):
    from uuid import NAMESPACE_URL, uuid5

    from scripts.seed import demo_record

    client, engine, password = demo
    first = actors(client, engine, password, "common", "first")
    second = actors(client, engine, password, "common", "second")
    name = "split-basket"
    key = str(uuid5(NAMESPACE_URL, "lenden.invalid/credit-demo/" + name))
    orders = api(
        client,
        "POST",
        "/retailer/orders",
        first["r"],
        {
            "request_id": key,
            "items": [{"product_id": who["product"], "quantity": 10} for who in (first, second)],
        },
    )
    assert len(orders) == 2
    original = next(order for order in orders if order["supplier_id"] == first["supplier"])
    with Session(engine) as db, db.begin():
        product = db.get(Product, first["product"])
        sub_id = demo_record(
            db,
            Product,
            {"sku": "CREDIT-SUB", "supplier_id": first["supplier"]},
            brand_id=product.brand_id,
            name="Replacement pack",
            category="Credit demo",
            pack_label="One pack",
            units_per_pack=1,
            price_per_pack=90,
            minimum_packs=1,
            available_packs=50,
            service_area="Dhaka",
            lead_time_days=1,
        ).id
    oid = original["id"]
    proposal = api(
        client,
        "POST",
        f"/supplier/orders/{oid}/fulfilment",
        first["s"],
        {
            "expected_delivery": (credit_policy.now().date() + timedelta(days=2)).isoformat(),
            "items": [
                {
                    "item_id": original["items"][0]["id"],
                    "confirmed_packs": 8,
                    "replacement": {"product_id": sub_id, "quantity": 2},
                }
            ],
        },
    )
    rid = proposal["items"][0]["replacement"]["id"]
    assert client.post(f"/supplier/orders/{oid}/invoice", headers=first["s"], json={}).status_code == 409
    api(
        client,
        "POST",
        f"/retailer/orders/{oid}/replacements/{rid}/decision",
        first["r"],
        {"decision": "reject"},
    )
    first_order, allocation = dispatch(client, engine, first, name, delivered=8, confirmed=8)
    assert first_order == oid
    view = statements(client, first, oid, allocation, 8, 8, "correct", "accepted")
    assert [line["product_id"] for line in view["lines"]] == [first["product"]]
    other, allocation = dispatch(client, engine, second, name)
    statements(client, second, other, allocation, 10, 10, "correct", "accepted")
    assert (ledger_row(client, first, oid)["total"], ledger_row(client, second, other)["total"]) == (
        "800.00",
        "1000.00",
    )
    profile = api(client, "GET", f"/catalogue/suppliers/{first['supplier']}/reputation", first["r"])
    assert profile["rating"] == 100
    assert (
        client.get(
            f"/catalogue/suppliers/{first['retailer']}/reputation", headers=first["r"]
        ).status_code
        == 404
    )
    assert (
        client.post(
            f"/orders/{oid}/inspection-reports",
            headers=second["s"],
            json={"description": "Unrelated", "evidence": "Unrelated note"},
        ).status_code
        == 404
    )
    assert (
        client.post(
            f"/orders/{oid}/inspection-reports",
            headers=first["r"],
            json={"description": "Missing evidence"},
        ).status_code
        == 422
    )
    change = correction(
        client,
        first,
        oid,
        "accepted_units",
        allocation_id=view["lines"][0]["allocation_id"],
        new_units=7,
    )
    rejected = api(
        client,
        "PUT",
        f"/admin/orders/{oid}/ledger-corrections/{change['id']}",
        first["admin"],
        {"approve": False, "reason": "Original confirmed count was correct."},
    )
    assert rejected["status"] == "rejected" and ledger_row(client, first, oid)["total"] == "800.00"

from uuid import uuid4
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.services.fulfilment import record_delivery_stage
from app.models.core import Business, Order, Product
from app.models.inventory import StockBalance, StockMovement
from scripts.seed_admin import seed_admin
from test_workflows import login


@pytest.fixture
def delivery(demo):
    client, engine, _ = demo
    retailer = login(demo, "retailer-a")
    supplier = login(demo, "supplier-b")
    with Session(engine) as db, db.begin():
        order = db.scalar(select(Order).where(Order.status == "accepted"))
        actor = db.get(Business, order.supplier_id)
        line = order.items[0]
        path = f"/retailer/order-lines/{line.id}/receipt"
        body = {"product_id": line.product_id, "units": 15}
        assert client.post(path, headers=retailer, json=body).status_code == 409
        # Published delivery hook, standing in for the unpublished proof-of-delivery caller.
        record_delivery_stage(db, actor, order, "on_route")
        record_delivery_stage(db, actor, order, "delivered_in_inspection")
        order_id = order.id
    assert client.post(path, headers=retailer, json=dict(body, units=16)).status_code == 422
    response = client.post(path, headers=retailer, json=body)
    assert response.status_code == 201, response.text
    assert client.post(path, headers=retailer, json=body).json() == response.json()
    assert client.post(path, headers=retailer, json=dict(body, units=14)).status_code == 409
    return retailer, supplier, response.json(), order_id


@pytest.mark.parametrize("remedy,damaged,expected", [
    ("replacement", False, 15), ("refund", False, 12), ("credit_note", True, 12)])
def test_return_lifecycle(demo, delivery, remedy, damaged, expected):
    client = demo[0]
    retailer, supplier, receipt, order_id = delivery
    inventory = f"/inventory/items/{receipt['item_id']}"
    data = dict(request_id=str(uuid4()), receipt_id=receipt["receipt_id"], quantity=3, reason="Broken packaging", remedy=remedy)
    if damaged:
        data["damage_id"] = client.post(inventory + "/damage", headers=retailer, json={"quantity": 3}).json()["movement_id"]
    foreign = login(demo, "retailer-b")
    assert client.post("/retailer/returns", headers=foreign, json=data).status_code == 404
    assert client.post("/retailer/returns", headers=retailer, json=dict(data, quantity=16)).status_code == 409
    case = client.post("/retailer/returns", headers=retailer, json=data)
    assert case.status_code == 201, case.text
    key = case.json()["id"]
    path = "/retailer/returnable-receipts"
    options = client.get(path, headers=retailer).json()
    option = next(row for row in options if row["receipt_id"] == receipt["receipt_id"])
    assert option["remaining"] == 12 and option["order_id"] == order_id
    assert option["product_name"] == case.json()["product_name"]
    assert all(row["receipt_id"] != receipt["receipt_id"] for row in client.get(path, headers=foreign).json())
    assert client.post("/retailer/returns", headers=retailer, json=data).json()["id"] == key
    if damaged:
        assert client.post("/retailer/returns", headers=retailer, json=dict(data, request_id=str(uuid4()))).status_code == 409
    decision = f"/supplier/returns/{key}/decision"
    review = {"decision": "approve", "reason": "Verified receipt"}
    assert client.post(decision, headers=login(demo, "supplier-a"), json=review).status_code == 404
    assert client.post(decision, headers=supplier, json=review).json()["status"] == "approved"
    path = f"/retailer/returns/{key}"
    assert client.post(path + "/handover", headers=retailer).status_code == 200
    assert client.post(path + "/handover", headers=retailer).status_code == 409
    assert client.get(inventory, headers=retailer).json()["quantity"] == 12
    reference = {"reference": "Retailer receipt ABC"}
    assert client.post(path + "/settlement", headers=retailer, json=reference).json()["status"] == "completed"
    assert client.post(path + "/settlement", headers=retailer, json=reference).status_code == 409
    assert client.get(inventory, headers=retailer).json()["quantity"] == expected
    order = client.get(f"/retailer/orders/{order_id}", headers=retailer).json()
    assert "return_completed" in [event["event"] for event in order["history"]]


def test_parallel_returns_share_one_eligibility_limit(demo, delivery):
    retailer, _, receipt, order_id = delivery
    client = demo[0]
    def request(_):
        return client.post("/retailer/returns", headers=retailer, json={
            "receipt_id": receipt["receipt_id"], "request_id": str(uuid4()), "reason": "Broken",
            "quantity": 10, "remedy": "refund"}).status_code
    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(request, range(2))) == [201, 409]
    saved, = client.get(f"/retailer/orders/{order_id}/receipts", headers=retailer).json()
    assert (saved["receipt_id"], saved["pack_size"], saved["units"]) == (receipt["receipt_id"], 5, 15)


def test_rejected_request_releases_units_and_short_stock_blocks_handover(demo, delivery):
    retailer, supplier, receipt, _ = delivery
    client = demo[0]
    data = dict(receipt_id=receipt["receipt_id"], quantity=15, reason="Incorrect goods", remedy="refund")
    def request():
        return client.post("/retailer/returns", headers=retailer, json=dict(data, request_id=str(uuid4()))).json()["id"]
    key = request()
    assert client.post(f"/supplier/returns/{key}/decision", headers=supplier,
                       json={"decision": "reject", "reason": "Incorrect reference"}).json()["status"] == "rejected"
    key = request()
    client.post(f"/supplier/returns/{key}/decision", headers=supplier, json={"decision":"approve","reason":"Verified"})
    client.post(f"/inventory/items/{receipt['item_id']}/sales", headers=retailer, json={"quantity": 1})
    assert client.post(f"/retailer/returns/{key}/handover", headers=retailer).status_code == 409


def test_reorder_to_order_and_complaint(demo, delivery):
    client = demo[0]
    retailer, supplier, receipt, order_id = delivery
    item = f"/inventory/items/{receipt['item_id']}"
    alerts = "/inventory/reorder-alerts"
    client.post(item + "/damage", headers=retailer, json={"quantity": 15})
    cold = next(a for a in client.get(alerts, headers=retailer).json() if a["item_id"] == receipt["item_id"])
    assert cold["sales_units"] == cold["suggested_packs"] == 0
    assert client.get(item, headers=login(demo, "retailer-b")).status_code == 404
    complaint = client.post(f"/orders/{order_id}/complaints", headers=retailer, json={"description":"Broken seal"})
    assert complaint.status_code == 201, complaint.text
    cid = complaint.json()["complaint_id"]
    assert client.get(f"/supplier/complaints/{cid}", headers=supplier).status_code == 200
    assert client.post(f"/supplier/complaints/{cid}/replies", headers=supplier,
                       json={"message": "Inspected the shipment"}).status_code == 201
    assert client.post(f"/complaints/{cid}/decisions", headers=retailer,
                       json={"status": "escalated", "reason": "Still disputed"}).status_code == 200
    with Session(demo[1]) as db, db.begin():
        seed_admin(db, "admin@demo.lenden.invalid", demo[2])
    closed = client.post(f"/admin/complaints/{cid}/resolution", headers=login(demo, "admin"),
                         json={"reason": "Inspected supplier evidence"})
    assert closed.json()["status"] == "resolved"
    assert len(closed.json()["decisions"]) == 2
    assert client.post(f"/supplier/complaints/{cid}/replies", headers=supplier,
                       json={"message": "Late reply"}).status_code == 409


def test_budget_minimum_and_order_conversion(demo, delivery):
    client = demo[0]
    retailer, _, receipt, _ = delivery
    item = f"/inventory/items/{receipt['item_id']}"
    assert client.post(item + "/sales", headers=retailer, json={"quantity": 12}).status_code == 201
    url = "/inventory/reorder-alerts/publish"
    assert client.post(url + "?budget=1000", headers=retailer).json()[0]["suggested_packs"] == 0
    alert = client.post(url + "?budget=1095", headers=retailer).json()[0]
    assert (alert["sales_units"], alert["stock_units"], alert["suggested_packs"]) == (12, 3, 3)
    rec, = client.get("/retailer/recommendations", headers=retailer).json()
    def order():
        return client.post("/retailer/orders", headers=retailer, json={
            "request_id": str(uuid4()), "items": [{"recommendation_id": rec["id"]}]})
    assert order().status_code == 201
    client.post(url + "?budget=0", headers=retailer)
    assert order().status_code == 404


def test_shared_budget_and_stale_sales(demo, delivery):
    client, engine, _ = demo
    retailer, _, receipt, _ = delivery
    with Session(engine) as db, db.begin():
        rice = db.get(StockBalance, receipt["item_id"])
        # Isolate the two-product budget scenario from the changing demo catalogue.
        starter = list(db.scalars(select(StockBalance.item_id).where(
            StockBalance.store_id == rice.store_id, StockBalance.item_id != rice.item_id)))
        db.execute(delete(StockMovement).where(StockMovement.item_id.in_(starter)))
        db.execute(delete(StockBalance).where(StockBalance.item_id.in_(starter)))
        lime = db.scalar(select(Product).filter_by(sku="DEMO-LIME"))
        soda = StockBalance(store_id=rice.store_id, sku_id=str(lime.id), quantity=0)
        db.add(soda)
        db.flush()
        # Opening inventory and historical movements for a second catalogue item.
        now = datetime.now(timezone.utc)
        for kind, quantity, days_ago in [("purchase_received", 10, 50), ("sale", -5, 40), ("sale", -5, 0)]:
            db.add(StockMovement(item_id=soda.item_id, movement_type=kind, quantity_change=quantity,
                                 recorded_at=now - timedelta(days=days_ago)))
    client.post(f"/inventory/items/{receipt['item_id']}/sales", headers=retailer, json={"quantity": 12})
    soda, rice = client.get("/inventory/reorder-alerts?budget=1095", headers=retailer).json()
    assert (soda["sales_units"], soda["observation_days"], soda["suggested_packs"]) == (5, 30, 2)
    # Soda has zero days of cover and consumes 240 BDT first. Rice's minimum costs 1,095.
    assert rice["suggested_packs"] == 0


def test_delivered_rice_can_be_sold_by_weight(demo, delivery):
    retailer, _, receipt, _ = delivery
    path = f"/inventory/items/{receipt['item_id']}"
    client = demo[0]
    assert client.get(path, headers=retailer).json()["unit"] == "kg"
    result = client.post(path + "/sales", headers=retailer, json={"quantity": 12.25})
    assert result.json()["quantity_remaining"] == 2.75
    balances = client.get("/inventory/items", headers=retailer).json()
    assert next(item for item in balances if item["item_id"] == receipt["item_id"])["days_remaining"] == 0.2
    alerts = client.get("/inventory/reorder-alerts", headers=retailer).json()
    rice = next(a for a in alerts if a["item_id"] == receipt["item_id"])
    assert (rice["unit"], rice["sales_units"], rice["stock_units"]) == ("kg", 12.25, 2.75)
    assert rice["suggested_packs"] == 24

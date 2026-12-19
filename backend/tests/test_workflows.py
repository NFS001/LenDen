from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from decimal import Decimal
import os
from threading import Barrier
from uuid import uuid4

from httpx import Headers
import jwt
import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.auth import TOKEN_ISSUER
from app.services.fulfilment import record_delivery_stage
from app.models.core import Business, Order, OrderHistory, OrderItem, Product, StockAllocation
from app.services.orders import owned_order
from scripts.seed import seed_demo

RETAILER = "/retailer/orders"
SUPPLIER = "/supplier/orders"
CATALOGUE = "/catalogue/products"


def login(demo, alias):
    client, _, password = demo
    response = client.post("/auth/admin/login" if alias == "admin" else "/auth/login", json={"email": f"{alias}@demo.lenden.invalid", "password": password})
    assert response.status_code == 200, response.text
    # HTTPX redacts Authorization when pytest displays arguments on a failure.
    return Headers({"Authorization": f"Bearer {response.json()['access_token']}"})


def product(demo, sku):
    with Session(demo[1]) as session:
        return session.scalar(select(Product).where(Product.sku == sku))


def place(demo, headers, sku, packs):
    response = demo[0].post(RETAILER, headers=headers, json={
        "request_id": str(uuid4()),
        "items": [{"product_id": product(demo, sku).id, "quantity": packs}],
    })
    assert response.status_code == 201, response.text
    return response.json()[0]


def fulfil_payload(order, packs, replacement=None):
    line = {"item_id": order["items"][0]["id"], "confirmed_packs": packs}
    if replacement:
        line["replacement"] = replacement
    date = (datetime.now(timezone.utc) + timedelta(days=3)).date().isoformat() if packs or replacement else None
    return {"items": [line], "expected_delivery": date}


def fulfil(demo, headers, order, packs, replacement=None):
    return demo[0].post(f"{SUPPLIER}/{order['id']}/fulfilment", headers=headers,
                        json=fulfil_payload(order, packs, replacement))


def test_authentication_roles_verification_and_ownership(demo):
    client, engine, password = demo
    assert client.get(CATALOGUE).status_code == 401
    assert client.post("/auth/login", json={"email": "retailer-a@demo.lenden.invalid",
                                            "password": "wrong"}).status_code == 401
    malformed = client.post("/auth/login", json={"email": "x", "password": ["do not echo this"]})
    assert malformed.status_code == 422 and "do not echo this" not in malformed.text
    ra, rb, sa, sb = (login(demo, alias) for alias in ("retailer-a", "retailer-b", "supplier-a", "supplier-b"))
    assert client.get(CATALOGUE, headers=sa).status_code == 403
    assert client.get(SUPPLIER, headers=ra).status_code == 403
    assert client.get(RETAILER, headers=sa).status_code == 403

    placed = place(demo, ra, "DEMO-LIME", 2)
    assert client.get(f"{RETAILER}/{placed['id']}", headers=rb).status_code == 404
    assert fulfil(demo, sb, placed, 2).status_code == 404
    assert all(order["id"] != placed["id"] for order in client.get(SUPPLIER, headers=sb).json()["items"])
    with Session(engine) as db, db.begin():
        business = db.scalar(select(Business).where(Business.email == "retailer-a@demo.lenden.invalid"))
        business.verified = False
        account_id = business.id
    assert client.get(RETAILER, headers=ra).status_code == 403

    now = datetime.now(timezone.utc)
    expired = jwt.encode({"sub": str(account_id), "iat": now - timedelta(hours=2),
                          "exp": now - timedelta(hours=1), "iss": TOKEN_ISSUER},
                         os.environ["APP_SECRET"], algorithm="HS256")
    assert client.get(RETAILER, headers={"Authorization": f"Bearer {expired}"}).status_code == 401


def test_catalogue_search_filters_and_pagination(demo):
    client, engine, _ = demo
    headers = login(demo, "retailer-a")
    first = client.get(CATALOGUE, headers=headers, params={"search": "sOdA", "page_size": 1}).json()
    second = client.get(CATALOGUE, headers=headers, params={"search": "sOdA", "page_size": 1, "page": 2}).json()
    assert first["total"] == second["total"] == 2 and first["items"][0]["id"] != second["items"][0]["id"]
    lime = product(demo, "DEMO-LIME")
    params = {"available": True, "category": "bEvErAgEs", "brand_id": lime.brand_id,
              "supplier_id": lime.supplier_id, "min_price": "100.00", "max_price": "200.00"}
    matches = client.get(CATALOGUE, headers=headers, params=params)
    assert matches.status_code == 200, matches.text
    assert [item["sku"] for item in matches.json()["items"]] == ["DEMO-LIME"]
    assert client.get(CATALOGUE, headers=headers, params={"available": False}).json()["total"] == 1
    assert client.get(CATALOGUE, headers=headers, params={"search": "%"}).json()["total"] == 0
    detail = client.get(f"{CATALOGUE}/{lime.id}", headers=headers).json()
    assert detail["units_per_pack"] == 12 and detail["minimum_packs"] == 2
    assert [offer["code"] for offer in detail["offers"]] == ["DEMO-LIME-10"]
    with Session(engine) as db, db.begin():
        db.get(Product, lime.id).brand.verified = False
    assert client.get(f"{CATALOGUE}/{lime.id}", headers=headers).status_code == 404
    with Session(engine) as db, db.begin():
        db.get(Product, lime.id).brand.verified = True
        db.get(Product, lime.id).supplier.verified = False
    assert client.get(f"{CATALOGUE}/{lime.id}", headers=headers).status_code == 404


def test_split_minimum_offers_recommendations_and_snapshots(demo):
    client, engine, _ = demo
    retailer = login(demo, "retailer-a")
    other = login(demo, "retailer-b")
    lime, rice = (product(demo, sku) for sku in ("DEMO-LIME", "DEMO-RICE"))
    for quantity in (0, 1):
        response = client.post(RETAILER, headers=retailer, json={
            "request_id": str(uuid4()), "items": [{"product_id": lime.id, "quantity": quantity}],
        })
        assert response.status_code == 422
    suggestion, = client.get("/retailer/recommendations", headers=retailer).json()
    payload = {"request_id": str(uuid4()),
               "items": [{"recommendation_id": suggestion["id"]}, {"product_id": rice.id, "quantity": 3}]}
    assert client.post(RETAILER, headers=other, json=payload).status_code == 404
    created = client.post(RETAILER, headers=retailer, json=payload)
    assert created.status_code == 201, created.text
    lime_order, rice_order = created.json()
    assert lime_order["supplier_id"] != rice_order["supplier_id"]
    assert lime_order["requested_total"] == "432.00"
    assert lime_order["items"][0]["offer_code"] == "DEMO-LIME-10"
    assert rice_order["requested_total"] == "1095.00"
    with Session(engine) as db, db.begin():
        db.get(Product, lime.id).price_per_pack = Decimal("199.00")
    path = f"{RETAILER}/{lime_order['id']}"
    assert client.get(path, headers=retailer).json()["requested_total"] == "432.00"
    replay = client.post(RETAILER, headers=retailer, json={**payload, "items": list(reversed(payload["items"]))})
    assert [order["id"] for order in replay.json()] == [lime_order["id"], rice_order["id"]]
    payload["items"][0]["quantity"] = 5
    assert client.post(RETAILER, headers=retailer, json=payload).status_code == 409


def test_edits_cancellation_and_history(demo):
    client, _, _ = demo
    retailer, supplier = login(demo, "retailer-a"), login(demo, "supplier-a")
    order = place(demo, retailer, "DEMO-LIME", 2)
    path = f"{RETAILER}/{order['id']}"
    item_id = order["items"][0]["id"]
    assert order["items"][0]["offer_code"] is None
    edit = {"items": [{"item_id": item_id, "quantity": 4}]}
    result = client.patch(path, headers=retailer, json=edit)
    assert result.status_code == 200, result.text
    assert result.json()["requested_total"] == "432.00"
    assert client.patch(path, headers=retailer, json=edit).json() == result.json()
    cancelled = client.post(path + "/cancel", headers=retailer).json()
    assert cancelled["group"] == "closed"
    assert [event["event"] for event in cancelled["history"]] == [
        "order_placed", "quantities_updated", "order_cancelled",
    ]
    assert client.post(path + "/cancel", headers=retailer).json() == cancelled
    assert fulfil(demo, supplier, order, 2).status_code == 409
    locked_policy = place(demo, retailer, "DEMO-RICE", 3)
    locked_path = f"{RETAILER}/{locked_policy['id']}"
    assert client.post(locked_path + "/cancel", headers=retailer).status_code == 409
    assert client.patch(locked_path, headers=retailer, json={
        "items": [{"item_id": locked_policy["items"][0]["id"], "quantity": 4}],
    }).status_code == 409


@pytest.mark.parametrize(("confirmed", "status", "group"), [
    (4, "accepted", "processing"), (2, "partially_fulfilled", "processing"), (0, "rejected", "closed"),
])
def test_fulfilment_outcomes_and_retry(demo, confirmed, status, group):
    client, engine, _ = demo
    retailer, supplier = login(demo, "retailer-a"), login(demo, "supplier-a")
    order = place(demo, retailer, "DEMO-LIME", 4)
    before = product(demo, "DEMO-LIME").available_packs
    assert fulfil(demo, supplier, order, 5).status_code == 422
    response = fulfil(demo, supplier, order, confirmed)
    assert response.status_code == 200, response.text
    result = response.json()
    assert (result["status"], result["group"]) == (status, group)
    assert result["delivery_stage"] == "not_dispatched"
    assert result["confirmed_total"] == f"{108 * confirmed}.00"
    assert fulfil(demo, supplier, order, confirmed).json() == result
    assert product(demo, "DEMO-LIME").available_packs == before - confirmed
    with Session(engine) as db:
        assert db.scalar(select(func.count()).select_from(StockAllocation).where(
            StockAllocation.item_id == order["items"][0]["id"],
        )) == bool(confirmed)
    assert client.post(f"{RETAILER}/{order['id']}/cancel", headers=retailer).status_code == 409


@pytest.mark.parametrize(("decision", "status"), [("approve", "accepted"), ("reject", "partially_fulfilled")])
def test_replacement_decision_uses_proposed_quantity_and_price(demo, decision, status):
    client, engine, _ = demo
    retailer, other, supplier = (login(demo, alias) for alias in ("retailer-a", "retailer-b", "supplier-a"))
    order = place(demo, retailer, "DEMO-LIME", 4)
    orange = product(demo, "DEMO-ORANGE")
    replacement = {"product_id": orange.id, "quantity": 2}
    response = fulfil(demo, supplier, order, 2, replacement)
    assert response.status_code == 200, response.text
    proposed = response.json()
    assert proposed["status"] == "replacement_pending" and proposed["confirmed_total"] == "216.00"
    proposal = proposed["items"][0]["replacement"]
    assert (proposal["product_id"], proposal["quantity"], proposal["unit_price"]) == (orange.id, 2, "94.50")
    assert product(demo, "DEMO-ORANGE").available_packs == orange.available_packs
    with Session(engine) as db, db.begin():
        db.get(Product, orange.id).price_per_pack = Decimal("130.00")
    path = f"{RETAILER}/{order['id']}/replacements/{proposal['id']}/decision"
    assert client.post(path, headers=other, json={"decision": decision}).status_code == 404
    result = client.post(path, headers=retailer, json={"decision": decision})
    assert result.status_code == 200, result.text
    order_after = result.json()
    assert order_after["status"] == status
    assert order_after["confirmed_total"] == ("405.00" if decision == "approve" else "216.00")
    assert product(demo, "DEMO-ORANGE").available_packs == orange.available_packs - (2 if decision == "approve" else 0)
    assert client.post(path, headers=retailer, json={"decision": decision}).json() == order_after
    opposite = "reject" if decision == "approve" else "approve"
    assert client.post(path, headers=retailer, json={"decision": opposite}).status_code == 409


@pytest.mark.parametrize("same_order", [True, False])
def test_concurrent_allocations_use_postgresql_locks(demo, same_order):
    _, engine, _ = demo
    ra, rb, supplier = (login(demo, alias) for alias in ("retailer-a", "retailer-b", "supplier-a"))
    first = place(demo, ra, "DEMO-TEA", 1)
    second = first if same_order else place(demo, rb, "DEMO-TEA", 1)
    start = Barrier(2)

    def attempt(order):
        start.wait(timeout=10)
        return fulfil(demo, supplier, order, 1)

    with ThreadPoolExecutor(max_workers=2) as threads:
        responses = list(threads.map(attempt, (first, second)))
    assert sorted(result.status_code for result in responses) == ([200, 200] if same_order else [200, 409])
    tea = product(demo, "DEMO-TEA")
    assert tea.available_packs == 0
    with Session(engine) as db:
        assert db.scalar(select(func.count()).select_from(StockAllocation).where(
            StockAllocation.product_id == tea.id,
        )) == 1


def test_replacement_approval_fails_if_stock_is_taken(demo):
    client, _, _ = demo
    retailer, supplier = login(demo, "retailer-a"), login(demo, "supplier-a")
    order = place(demo, retailer, "DEMO-LIME", 2)
    tea = product(demo, "DEMO-TEA")
    proposed = fulfil(demo, supplier, order, 1, {"product_id": tea.id, "quantity": 1}).json()
    other_order = place(demo, retailer, "DEMO-TEA", 1)
    assert fulfil(demo, supplier, other_order, 1).status_code == 200
    proposal = proposed["items"][0]["replacement"]
    response = client.post(f"{RETAILER}/{order['id']}/replacements/{proposal['id']}/decision",
                           headers=retailer, json={"decision": "approve"})
    assert response.status_code == 409
    assert client.get(f"{RETAILER}/{order['id']}", headers=retailer).json() == proposed


def test_concurrent_retries_create_one_order_batch(demo):
    client, engine, _ = demo
    retailer = login(demo, "retailer-a")
    request_id = uuid4()
    payload = {"request_id": str(request_id), "items": [
        {"product_id": product(demo, "DEMO-LIME").id, "quantity": 2},
        {"product_id": product(demo, "DEMO-RICE").id, "quantity": 3},
    ]}
    start = Barrier(2)

    def submit():
        start.wait(timeout=10)
        return client.post(RETAILER, headers=retailer, json=payload)

    with ThreadPoolExecutor(max_workers=2) as threads:
        responses = [threads.submit(submit) for _ in range(2)]
        first, second = (future.result() for future in responses)
    assert first.status_code == second.status_code == 201
    assert first.json() == second.json()
    with Session(engine) as db:
        assert db.scalar(select(func.count()).select_from(Order).where(Order.request_id == request_id)) == 2


def test_insufficient_stock_rolls_back_whole_fulfilment(demo):
    client, _, _ = demo
    retailer, supplier = login(demo, "retailer-a"), login(demo, "supplier-a")
    lime, tea = (product(demo, sku) for sku in ("DEMO-LIME", "DEMO-TEA"))
    placed = client.post(RETAILER, headers=retailer, json={
        "request_id": str(uuid4()), "items": [{"product_id": lime.id, "quantity": 2},
                                             {"product_id": tea.id, "quantity": 1}],
    })
    assert placed.status_code == 201, placed.text
    order, = placed.json()
    competitor = place(demo, retailer, "DEMO-TEA", 1)
    assert fulfil(demo, supplier, competitor, 1).status_code == 200
    delivery = (datetime.now(timezone.utc) + timedelta(days=3)).date().isoformat()
    response = client.post(f"{SUPPLIER}/{order['id']}/fulfilment", headers=supplier, json={
        "expected_delivery": delivery,
        "items": [{"item_id": item["id"], "confirmed_packs": item["quantity"]} for item in order["items"]],
    })
    assert response.status_code == 409
    assert product(demo, "DEMO-LIME").available_packs == lime.available_packs
    assert client.get(f"{RETAILER}/{order['id']}", headers=retailer).json() == order


def test_delivery_integration_and_seed_repeatability(demo):
    client, engine, password = demo
    retailer, supplier = login(demo, "retailer-a"), login(demo, "supplier-a")
    order = place(demo, retailer, "DEMO-LIME", 2)
    assert fulfil(demo, supplier, order, 2).status_code == 200
    stock = product(demo, "DEMO-LIME").available_packs

    with Session(engine) as db, db.begin():
        actor = db.scalar(select(Business).where(Business.email == "supplier-a@demo.lenden.invalid"))
        locked = owned_order(db, actor, order["id"], lock=True)
        record_delivery_stage(db, actor, locked, "on_route")
        record_delivery_stage(db, actor, locked, "delivered_in_inspection")
        tables = (Business, Product, Order, OrderItem, StockAllocation, OrderHistory)
        before = [db.scalar(select(func.count()).select_from(table)) for table in tables]
        seed_demo(db, password)
        after = [db.scalar(select(func.count()).select_from(table)) for table in tables]
        assert before == after

    response = client.get(f"{RETAILER}/{order['id']}", headers=retailer).json()
    assert response["status"] == "delivered" and response["group"] == "delivered"
    assert [event["event"] for event in response["history"]][-2:] == ["on_route", "delivered_in_inspection"]
    filtered = client.get(RETAILER, headers=retailer, params={"group": "delivered"}).json()
    assert filtered["total"] == 1
    assert product(demo, "DEMO-LIME").available_packs == stock


def driver_login(demo, number=1):
    response = demo[0].post("/driver/login", json={"phone": f"0170000000{number}", "password": demo[2]})
    assert response.status_code == 200, response.text
    return {"Authorization": "Bearer " + response.json()["access_token"]}


def test_shop_product_with_barcode_and_opening_stock(demo):
    client = demo[0]
    headers = login(demo, "retailer-a")
    data = dict(name="Rice", brand="Local mill", barcode="0012345678912", units=0.5, opening=5, unit="kg")
    item = client.post("/inventory/items", headers=headers, json=data).json()
    assert float(item["quantity"]) == 5
    assert client.post("/inventory/items", headers=headers, json=data).status_code == 409
    rows = client.get("/inventory/items", headers=headers).json()
    assert len([row for row in rows if row.get("brand") == "Local mill"]) == 1
    scan = client.get("/inventory/barcode", headers=headers, params={"barcode":data["barcode"]}).json()
    assert scan["item_id"] == item["item_id"]
    sale = client.post(f"/inventory/items/{item['item_id']}/sales", headers=headers,
                       json={"quantity":float(scan["units"])})
    assert float(sale.json()["quantity_remaining"]) == 4.5

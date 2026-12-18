from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from threading import Barrier
from uuid import uuid4

from fastapi import HTTPException
import pytest
from sqlalchemy import func, select, text, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.services.fulfilment import record_delivery_stage
from app.models.core import (
    Brand, Business, Offer, Order, OrderHistory, OrderItem, Product,
    ReorderRecommendation, Replacement, StockAllocation,
)
from app.services.orders import owned_order
from scripts.seed import seed_demo
from test_workflows import CATALOGUE, RETAILER, SUPPLIER, fulfil, fulfil_payload, login, place, product


def submit(client, headers, items):
    return client.post(RETAILER, headers=headers, json={"request_id": str(uuid4()), "items": items})


def select_packs(demo, sku, quantity):
    return {"product_id": product(demo, sku).id, "quantity": quantity}


def delivery_date(days=1):
    return (datetime.now(timezone.utc) + timedelta(days=days)).date().isoformat()


def order_count(engine):
    with Session(engine) as db:
        return db.scalar(select(func.count()).select_from(Order))


def allocations(engine, order_id):
    with Session(engine) as db:
        return db.execute(select(StockAllocation.product_id, StockAllocation.packs)
                          .join(OrderItem, StockAllocation.item_id == OrderItem.id)
                          .where(OrderItem.order_id == order_id).order_by(StockAllocation.id)).all()


def replacement_path(order, line=0):
    replacement_id = order["items"][line]["replacement"]["id"]
    return f"{RETAILER}/{order['id']}/replacements/{replacement_id}/decision"


def concurrently(*calls):
    barrier = Barrier(len(calls))

    def run(call):
        barrier.wait(timeout=10)
        return call()

    with ThreadPoolExecutor(max_workers=len(calls)) as workers:
        return list(workers.map(run, calls))


def test_token_errors_and_all_cross_account_order_actions(demo):
    client, engine, password = demo
    ra, rb, sa, sb = (login(demo, alias) for alias in ("retailer-a", "retailer-b", "supplier-a", "supplier-b"))
    signature = ra["Authorization"].rsplit(".", 1)[1]
    changed = ("A" if signature[0] != "A" else "B") + signature[1:]
    tampered = ra["Authorization"].rsplit(".", 1)[0] + "." + changed
    for authorization in ("Bearer malformed.jwt", tampered, "Basic dummy"):
        denied = client.get(CATALOGUE, headers={"Authorization": authorization})
        assert denied.status_code == 401
        sanitized = "traceback" not in denied.text.lower() and authorization not in denied.text
        assert sanitized, "Authentication error exposed internal details"
    login_error = client.post("/auth/login", json={"email": "unknown@example.invalid", "password": password})
    assert login_error.status_code == 401
    sanitized = password not in login_error.text
    assert sanitized, "Login error exposed a supplied password"

    order = place(demo, ra, "DEMO-LIME", 4)
    path = f"{RETAILER}/{order['id']}"
    assert client.patch(path, headers=rb, json={
        "items": [{"item_id": order["items"][0]["id"], "quantity": 5}],
    }).status_code == 404
    assert client.post(path + "/cancel", headers=rb).status_code == 404
    assert client.get(f"{SUPPLIER}/{order['id']}", headers=sb).status_code == 404
    assert client.get(path, headers=ra).json() == order
    with Session(engine) as db, db.begin():
        db.get(Business, order["supplier_id"]).verified = False
    assert client.get(SUPPLIER, headers=sa).status_code == 403
    assert fulfil(demo, sa, order, 4).status_code == 403
    assert allocations(engine, order["id"]) == []


def test_catalogue_inactive_empty_invalid_and_complete_details(demo):
    client, engine, _ = demo
    headers = login(demo, "retailer-a")
    lime = product(demo, "DEMO-LIME")
    detail_path = f"{CATALOGUE}/{lime.id}"
    detail = client.get(detail_path, headers=headers).json()
    assert detail == {
        "supplier_reputation": {"business_id": lime.supplier_id, "business_name": "LenDen Demo Beverage Supply",
                                "rating": 100, "flag": "green", "warning": "Good standing.",
                                "categories": [], "serious_receipt_warning": False},
        "advance_percent": 20, "credit_days": 14, "selling_label": None, "retail_price": None,
        "id": lime.id, "sku": "DEMO-LIME", "name": "Demo Lime Soda", "category": "Beverages",
        "name_bn": "লেবুর সোডা", "image_path": "/products/lime.webp",
        "brand_id": lime.brand_id, "brand": "LenDen Demo River Pop",
        "supplier_id": lime.supplier_id, "supplier": "LenDen Demo Beverage Supply",
        "pack_label": "12 x 330 ml", "units_per_pack": 12, "price_per_pack": "120.00",
        "available_packs": lime.available_packs, "minimum_packs": 2, "lead_time_days": 2,
        "service_area": "Dhaka", "offers": detail["offers"],
    }
    assert detail["offers"][0]["minimum_packs"] == 4 and detail["offers"][0]["percent_off"] == "10.00"
    for term in ("DEMO-LIME", "Demo River Pop", "লেবুর"):
        found = client.get(CATALOGUE, headers=headers, params={"search": term}).json()
        assert any(item["id"] == lime.id for item in found["items"])
    assert client.get(CATALOGUE, headers=headers, params={"page": 99}).json()["items"] == []
    assert client.get(CATALOGUE, headers=headers, params={"category": "missing"}).json()["total"] == 0
    for query in ({"page": 0}, {"page_size": 101}, {"brand_id": -1}, {"supplier_id": "bad"},
                  {"available": "maybe"}, {"max_price": "-1"}, {"min_price": "1.001"},
                  {"min_price": "12", "max_price": "11"}, {"search": "x" * 101}):
        assert client.get(CATALOGUE, headers=headers, params=query).status_code == 422
    assert client.get(f"{CATALOGUE}/0", headers=headers).status_code == 422
    with Session(engine) as db, db.begin():
        db.get(Product, lime.id).active = False
    assert client.get(detail_path, headers=headers).status_code == 404
    assert client.get(CATALOGUE, headers=headers, params={"search": "DEMO-LIME"}).json()["items"] == []


def test_offer_boundary_best_rate_tie_and_half_up_rounding(demo, monkeypatch):
    client, engine, _ = demo
    headers = login(demo, "retailer-a")
    lime = product(demo, "DEMO-LIME")
    now = datetime(2030, 1, 2, 12, tzinfo=timezone.utc)

    class FixedClock(datetime):
        @classmethod
        def now(cls, tz=None):
            return now.astimezone(tz)

    monkeypatch.setattr("app.services.catalogue.datetime", FixedClock)
    monkeypatch.setattr("app.services.orders.datetime", FixedClock)
    with Session(engine) as db, db.begin():
        db.get(Product, lime.id).price_per_pack = Decimal("100.05")
        db.execute(update(Offer).where(Offer.product_id == lime.id).values(expires_at=now))
        for code, rate, minimum, expiry in [
            ("EXACTLY-NOW", 80, 2, now),
            ("FIRST-TIE", 10, 4, now + timedelta(microseconds=1)),
            ("SECOND-TIE", 10, 4, now + timedelta(days=1)),
            ("LARGER-BUT-MINIMUM", 25, 5, now + timedelta(days=1)),
            ("SMALL-RATE", 5, 2, now + timedelta(days=1)),
        ]:
            db.add(Offer(product_id=lime.id, code=code, label=code,
                         percent_off=rate, minimum_packs=minimum, expires_at=expiry))
    detail = client.get(f"{CATALOGUE}/{lime.id}", headers=headers).json()
    assert {offer["code"] for offer in detail["offers"]} == {
        "FIRST-TIE", "SECOND-TIE", "LARGER-BUT-MINIMUM", "SMALL-RATE",
    }
    for packs, code, price, total in [
        (3, "SMALL-RATE", "95.05", "285.15"),
        (4, "FIRST-TIE", "90.05", "360.20"),
        (5, "LARGER-BUT-MINIMUM", "75.04", "375.20"),
    ]:
        order = place(demo, headers, "DEMO-LIME", packs)
        assert (order["items"][0]["offer_code"], order["items"][0]["unit_price"],
                order["requested_total"]) == (code, price, total)
    now += timedelta(microseconds=1)
    assert place(demo, headers, "DEMO-LIME", 4)["items"][0]["offer_code"] == "SECOND-TIE"


def test_order_validation_and_failed_submission_is_atomic(demo):
    client, engine, _ = demo
    headers = login(demo, "retailer-a")
    valid = select_packs(demo, "DEMO-LIME", 4)
    before = order_count(engine)
    for items in ([], [{**valid, "quantity": 1.5}], [{**valid, "quantity": True}],
                  [{**valid, "quantity": 100_001}], [{**valid, "unit_price": "0.01"}],
                  [{"product_id": valid["product_id"]}], [{"product_id": 0, "quantity": 2}],
                  [{**valid, "recommendation_id": 1}], [valid, valid],
                  [valid, select_packs(demo, "DEMO-RICE", 2)]):
        assert submit(client, headers, items).status_code == 422
    assert client.post(RETAILER, headers=headers, json={
        "request_id": str(uuid4()), "items": [valid], "requested_total": "0.01",
    }).status_code == 422
    assert submit(client, headers, [valid, {"product_id": 2_147_483_647, "quantity": 2}]).status_code == 404
    assert submit(client, headers, [valid, select_packs(demo, "DEMO-MANGO", 1)]).status_code == 409
    assert order_count(engine) == before


def test_order_full_snapshot_and_two_edit_rollback(demo):
    client, engine, _ = demo
    headers = login(demo, "retailer-a")
    data = [select_packs(demo, "DEMO-LIME", 4), select_packs(demo, "DEMO-ORANGE", 2)]
    response = submit(client, headers, data)
    assert response.status_code == 201
    order, = response.json()
    path = f"{RETAILER}/{order['id']}"
    first, second = order["items"]
    with Session(engine) as db, db.begin():
        lime = db.get(Product, first["product_id"])
        lime.name, lime.pack_label, lime.price_per_pack = "New lime name", "Changed pack", Decimal("150.00")
        active = db.scalar(select(Offer).where(Offer.product_id == lime.id, Offer.code == first["offer_code"]))
        active.label, active.percent_off = "Changed offer", Decimal("20.00")

    assert client.get(path, headers=headers).json() == order
    edits = {"items": [{"item_id": first["id"], "quantity": 5}, {"item_id": second["id"], "quantity": 999}]}
    assert client.patch(path, headers=headers, json=edits).status_code == 409
    assert client.get(path, headers=headers).json() == order
    assert client.patch(path, headers=headers, json={"items": [edits["items"][0]] * 2}).status_code == 422
    assert client.patch(path, headers=headers, json={"items": [{"item_id": 2_147_483_647, "quantity": 5}]}).status_code == 422
    assert allocations(engine, order["id"]) == []
    with Session(engine) as db:
        first_row = db.get(OrderItem, first["id"])
        second_row = db.get(OrderItem, second["id"])
        assert (first_row.quantity, first_row.unit_price, first_row.offer_percent) == (4, Decimal("108.00"), Decimal("10.00"))
        assert (second_row.quantity, second_row.unit_price) == (2, Decimal("94.50"))
    edited = client.patch(path, headers=headers, json={"items": edits["items"][:1]}).json()
    assert edited["items"][0]["product_name"] == "New lime name"
    assert edited["items"][0]["pack_label"] == "Changed pack"
    assert edited["items"][0]["offer_label"] == "Changed offer"
    assert edited["items"][1] == second and edited["requested_total"] == "789.00"


def test_retailer_and_supplier_group_filters_and_pagination(demo):
    client, _, _ = demo
    ra, sa = login(demo, "retailer-a"), login(demo, "supplier-a")
    pending = place(demo, ra, "DEMO-LIME", 2)
    cancelled = place(demo, ra, "DEMO-LIME", 2)
    assert client.post(f"{RETAILER}/{cancelled['id']}/cancel", headers=ra).status_code == 200
    for base, headers in [(RETAILER, ra), (SUPPLIER, sa)]:
        for group, statuses in [("pending", {"pending"}),
                                ("processing", {"accepted", "partially_fulfilled", "replacement_pending"}),
                                ("closed", {"cancelled", "rejected"})]:
            response = client.get(base, headers=headers, params={"group": group})
            assert response.status_code == 200
            assert response.json()["items"] and {row["status"] for row in response.json()["items"]} <= statuses
        first = client.get(base, headers=headers, params={"group": "pending", "page_size": 1}).json()
        second = client.get(base, headers=headers, params={"group": "pending", "page_size": 1, "page": 2}).json()
        assert first["total"] == second["total"] >= 2
        assert first["items"][0]["id"] == pending["id"] != second["items"][0]["id"]
        assert client.get(base, headers=headers, params={"group": "unknown"}).status_code == 422
    assert client.get(f"{SUPPLIER}/{pending['id']}", headers=sa).json() == pending


def test_fulfilment_mixed_lines_dates_and_item_validation(demo):
    client, engine, _ = demo
    ra, sa = login(demo, "retailer-a"), login(demo, "supplier-a")
    data = [select_packs(demo, "DEMO-LIME", 4), select_packs(demo, "DEMO-ORANGE", 2),
            select_packs(demo, "DEMO-TEA", 1)]
    order, = submit(client, ra, data).json()
    foreign = place(demo, ra, "DEMO-LIME", 2)
    first, second, _ = order["items"]
    lines = [{"item_id": item["id"], "confirmed_packs": packs} for item, packs in zip(order["items"], (4, 1, 0))]
    endpoint = f"{SUPPLIER}/{order['id']}/fulfilment"
    for decisions, date in [(lines, None), (lines, delivery_date(-1)), (lines[:2], delivery_date()),
                            (lines[:2] + [lines[0]], delivery_date()),
                            (lines[:2] + [{"item_id": foreign["items"][0]["id"], "confirmed_packs": 0}], delivery_date()),
                            ([{**line, "confirmed_packs": 0} for line in lines], delivery_date())]:
        response = client.post(endpoint, headers=sa, json={"items": decisions, "expected_delivery": date})
        assert response.status_code == 422
    assert client.get(f"{RETAILER}/{order['id']}", headers=ra).json() == order
    assert allocations(engine, order["id"]) == []
    stock = [product(demo, sku).available_packs for sku in ("DEMO-LIME", "DEMO-ORANGE", "DEMO-TEA")]
    payload = {"items": lines, "expected_delivery": delivery_date(0)}
    decision = client.post(endpoint, headers=sa, json=payload)
    assert decision.status_code == 200, decision.text
    assert decision.json()["status"] == "partially_fulfilled"
    assert decision.json()["confirmed_total"] == "526.50"
    assert [item["confirmed_packs"] for item in decision.json()["items"]] == [4, 1, 0]
    assert [product(demo, sku).available_packs for sku in ("DEMO-LIME", "DEMO-ORANGE", "DEMO-TEA")] == [
        stock[0] - 4, stock[1] - 1, stock[2],
    ]
    assert allocations(engine, order["id"]) == [(first["product_id"], 4), (second["product_id"], 1)]
    assert [entry["event"] for entry in decision.json()["history"]] == ["order_placed", "fulfilment_recorded"]
    assert client.post(endpoint, headers=sa, json={**payload, "items": lines[::-1]}).json() == decision.json()


def test_two_replacements_resolve_independently_and_validate_products(demo):
    client, engine, _ = demo
    ra, sa = login(demo, "retailer-a"), login(demo, "supplier-a")
    order, = submit(client, ra, [select_packs(demo, "DEMO-LIME", 2), select_packs(demo, "DEMO-ORANGE", 1)]).json()
    lime, orange = order["items"]
    tea, rice, mango = (product(demo, sku) for sku in ("DEMO-TEA", "DEMO-RICE", "DEMO-MANGO"))
    path = f"{SUPPLIER}/{order['id']}/fulfilment"
    lines = [{"item_id": lime["id"], "confirmed_packs": 0},
             {"item_id": orange["id"], "confirmed_packs": 0}]
    for substitute, quantity, status in [(lime["product_id"], 1, 422), (orange["product_id"], 3, 422),
                                         (rice.id, 1, 404), (mango.id, 1, 409)]:
        response = client.post(path, headers=sa, json={"expected_delivery": delivery_date(),
            "items": [{**lines[0], "replacement": {"product_id": substitute, "quantity": quantity}}, lines[1]],
        })
        assert response.status_code == status
    lines[0]["replacement"] = {"product_id": tea.id, "quantity": 1}
    lines[1]["replacement"] = {"product_id": lime["product_id"], "quantity": 1}
    # Lime's catalogue minimum applies even when a supplier suggests a replacement.
    assert client.post(path, headers=sa, json={"expected_delivery": delivery_date(), "items": lines}).status_code == 422
    lines[1]["replacement"] = {"product_id": tea.id, "quantity": 1}
    proposed = client.post(path, headers=sa, json={"expected_delivery": delivery_date(), "items": lines}).json()
    assert proposed["status"] == "replacement_pending" and proposed["confirmed_total"] == "0.00"
    assert allocations(engine, order["id"]) == [] and product(demo, "DEMO-TEA").available_packs == 1
    first = client.post(replacement_path(proposed), headers=ra, json={"decision": "approve"}).json()
    assert first["status"] == "replacement_pending" and first["confirmed_total"] == "210.00"
    assert first["items"][1]["replacement"]["status"] == "pending"
    assert client.post(replacement_path(proposed, 1), headers=ra, json={"decision": "approve"}).status_code == 409
    last = client.post(replacement_path(proposed, 1), headers=ra, json={"decision": "reject"}).json()
    assert last["status"] == "partially_fulfilled" and last["confirmed_total"] == "210.00"
    assert allocations(engine, order["id"]) == [(tea.id, 1)]
    assert [event["event"] for event in last["history"]][-2:] == ["replacement_approved", "replacement_rejected"]


@pytest.mark.parametrize("second_decision", ["approve", "reject"])
def test_concurrent_replacement_decisions_have_one_effect(demo, second_decision):
    client, engine, _ = demo
    ra, sa = login(demo, "retailer-a"), login(demo, "supplier-a")
    order = place(demo, ra, "DEMO-LIME", 2)
    tea = product(demo, "DEMO-TEA")
    proposal = fulfil(demo, sa, order, 0, {"product_id": tea.id, "quantity": 1}).json()
    path = replacement_path(proposal)
    first, second = concurrently(
        lambda: client.post(path, headers=ra, json={"decision": "approve"}),
        lambda: client.post(path, headers=ra, json={"decision": second_decision}),
    )
    assert sorted([first.status_code, second.status_code]) == ([200, 200] if second_decision == "approve" else [200, 409])
    final = client.get(f"{RETAILER}/{order['id']}", headers=ra).json()
    approved = final["items"][0]["replacement"]["status"] == "approved"
    assert approved == (first.status_code == 200)
    assert final["status"] == ("partially_fulfilled" if approved else "rejected")
    assert final["confirmed_total"] == ("210.00" if approved else "0.00")
    assert allocations(engine, order["id"]) == ([(tea.id, 1)] if approved else [])
    assert product(demo, "DEMO-TEA").available_packs == (0 if approved else 1)
    assert sum(event["event"] in {"replacement_approved", "replacement_rejected"} for event in final["history"]) == 1


def test_competing_replacement_approvals_cannot_oversell(demo):
    client, engine, _ = demo
    ra, rb, sa = (login(demo, alias) for alias in ("retailer-a", "retailer-b", "supplier-a"))
    tea = product(demo, "DEMO-TEA")
    orders = [place(demo, retailer, "DEMO-LIME", 2) for retailer in (ra, rb)]
    proposed = [fulfil(demo, sa, order, 0, {"product_id": tea.id, "quantity": 1}).json() for order in orders]
    first, second = concurrently(
        lambda: client.post(replacement_path(proposed[0]), headers=ra, json={"decision": "approve"}),
        lambda: client.post(replacement_path(proposed[1]), headers=rb, json={"decision": "approve"}),
    )
    assert sorted([first.status_code, second.status_code]) == [200, 409]
    assert product(demo, "DEMO-TEA").available_packs == 0
    assert sum(len(allocations(engine, order["id"])) for order in orders) == 1
    for proposal, retailer, response in zip(proposed, (ra, rb), (first, second)):
        if response.status_code == 409:
            assert client.get(f"{RETAILER}/{proposal['id']}", headers=retailer).json() == proposal


def test_replacement_approval_rejects_deactivated_product(demo):
    client, engine, _ = demo
    ra, sa = login(demo, "retailer-a"), login(demo, "supplier-a")
    order = place(demo, ra, "DEMO-LIME", 2)
    tea = product(demo, "DEMO-TEA")
    proposal = fulfil(demo, sa, order, 0, {"product_id": tea.id, "quantity": 1}).json()
    with Session(engine) as db, db.begin():
        db.get(Product, tea.id).active = False
    assert client.post(replacement_path(proposal), headers=ra, json={"decision": "approve"}).status_code == 409
    assert client.get(f"{RETAILER}/{order['id']}", headers=ra).json() == proposal
    assert product(demo, "DEMO-TEA").available_packs == 1 and allocations(engine, order["id"]) == []


@pytest.mark.parametrize("operation", ["replacement", "edit", "fulfilment"])
def test_supplier_reassignment_cannot_change_existing_order(demo, operation):
    client, engine, _ = demo
    ra, sa = login(demo, "retailer-a"), login(demo, "supplier-a")
    order = place(demo, ra, "DEMO-LIME", 2)
    sku = "DEMO-TEA" if operation == "replacement" else "DEMO-LIME"
    original = product(demo, sku)
    if operation == "replacement":
        order = fulfil(demo, sa, order, 0, {"product_id": original.id, "quantity": 1}).json()
    with Session(engine) as db, db.begin():
        receiver = db.scalar(select(Business).where(Business.email == "supplier-b@demo.lenden.invalid"))
        db.get(Product, original.id).supplier_id = receiver.id
    path = f"{RETAILER}/{order['id']}"
    if operation == "replacement":
        response = client.post(replacement_path(order), headers=ra, json={"decision": "approve"})
    elif operation == "edit":
        response = client.patch(path, headers=ra, json={"items": [{"item_id": order["items"][0]["id"], "quantity": 3}]})
    else:
        response = fulfil(demo, sa, order, 2)
    assert response.status_code == 409
    assert client.get(path, headers=ra).json() == order
    assert product(demo, sku).available_packs == original.available_packs
    assert allocations(engine, order["id"]) == []


def test_recommendation_default_obeys_maximum_whole_pack_limit(demo):
    client, engine, _ = demo
    ra = login(demo, "retailer-a")
    recommendation, = client.get("/retailer/recommendations", headers=ra).json()
    with Session(engine) as db, db.begin():
        db.get(ReorderRecommendation, recommendation["id"]).suggested_packs = 100_001
        db.get(Product, recommendation["product_id"]).available_packs = 100_001
    before = order_count(engine)
    selection = {"recommendation_id": recommendation["id"]}
    response = submit(client, ra, [selection])
    assert response.status_code == 422
    assert order_count(engine) == before
    assert submit(client, ra, [{**selection, "quantity": 4}]).status_code == 201


def test_database_constraints_and_seed_preserve_rows_and_relationships(demo):
    client, engine, password = demo
    ra = login(demo, "retailer-a")
    pending = next(item for item in client.get(RETAILER, headers=ra).json()["items"] if item["status"] == "pending")
    assert client.post(f"{RETAILER}/{pending['id']}/cancel", headers=ra).status_code == 200
    with Session(engine) as db, db.begin():
        assert db.scalars(text("SELECT version_num FROM alembic_version")).all() == ["reconciliation_0025"]
        assert db.scalar(text("SELECT current_schema()")).startswith("lenden_test_")
        lime = product(demo, "DEMO-LIME")
        item = db.get(OrderItem, pending["items"][0]["id"])
        allocation = db.scalar(select(StockAllocation).limit(1))
        invalid_updates = [
            update(Product).where(Product.id == lime.id).values(available_packs=-1),
            update(Product).where(Product.id == lime.id).values(supplier_id=2_147_483_647),
            update(OrderItem).where(OrderItem.id == item.id).values(confirmed_packs=item.quantity + 1),
            update(StockAllocation).where(StockAllocation.id == allocation.id).values(packs=0),
            update(StockAllocation).where(StockAllocation.id == allocation.id).values(item_id=2_147_483_647),
            update(Replacement).values(quantity=0),
        ]
        for query in invalid_updates:
            with pytest.raises(IntegrityError), db.begin_nested():
                db.execute(query)
        tables = [Business, Brand, Product, Offer, Order, OrderItem, OrderHistory,
                  ReorderRecommendation, Replacement, StockAllocation]

        def snapshot():
            return [db.execute(select(*model.__table__.columns).order_by(model.id)).all() for model in tables]

        before = snapshot()
        seed_demo(db, password)
        seed_demo(db, password)
        unchanged = snapshot() == before
        assert unchanged, "Repeat seeding changed existing rows"


def test_delivery_helper_rejects_wrong_actor_and_invalid_transitions(demo):
    _, engine, _ = demo
    with Session(engine) as db, db.begin():
        owner = db.scalar(select(Business).where(Business.email == "supplier-b@demo.lenden.invalid"))
        wrong = db.scalar(select(Business).where(Business.email == "supplier-a@demo.lenden.invalid"))
        order_id = db.scalar(select(Order.id).where(Order.supplier_id == owner.id, Order.status == "accepted"))
        order = owned_order(db, owner, order_id, lock=True)
        for actor, stage, status in [(wrong, "on_route", 403), (owner, "delivered_in_inspection", 409)]:
            with pytest.raises(HTTPException) as error:
                record_delivery_stage(db, actor, order, stage)
            assert error.value.status_code == status
        record_delivery_stage(db, owner, order, "on_route")
        record_delivery_stage(db, owner, order, "on_route")
        assert [event.event for event in order.history].count("on_route") == 1
        assert order.status == "accepted"

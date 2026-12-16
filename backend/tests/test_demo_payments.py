from uuid import uuid4

import pytest
from scripts.seed_credit import actors, dispatch, statements
from test_workflows import login


@pytest.mark.parametrize("units", [10, 8])
def test_simulator(demo, units, monkeypatch):
    client, engine, password = demo
    who = actors(client, engine, password)
    order, = client.post("/retailer/orders", headers=who["r"], json={
        "request_id":str(uuid4()), "items":[{"product_id":who["product"],"quantity":10}]
    }).json()
    oid = order["id"]
    url = f"/demo/orders/{oid}/payments"
    data = dict(request_id=str(uuid4()), amount="200", phase="advance", outcome="success")
    def post(**kw):
        return client.post(url, headers=who["r"], json={**data, **kw})
    assert client.get(url, headers=login(demo,"retailer-b")).status_code == 404
    assert client.post(url, headers=who["s"], json=data).status_code == 403
    assert post(amount="1001").status_code == 409
    assert post(request_id=str(uuid4()), outcome="failure").json()["payments"][0]["status"] == "Failed"
    assert post().json()["remaining"] == 800
    assert post().json()["payments"][1]["status"] == "Held"
    payments = "/supplier/payments/online"
    rows = client.get(payments, headers=who["s"]).json()
    assert len(rows) == 1 and rows[0]["state"] == "Held" and rows[0]["order_id"] == oid
    assert not client.get(payments, headers=login(demo, "supplier-b")).json()
    assert client.get(payments, headers=who["r"]).status_code == 403
    assert post(amount="50").status_code == 409
    assert post(request_id=str(uuid4())).status_code == 409
    assert post(request_id=str(uuid4()), phase="balance").status_code == 409
    _, aid = dispatch(client, engine, who, "simulation", delivered=units, order_id=oid)
    statements(client, who, oid, aid, units, units, "correct" if units==10 else "shortage",
               "accepted" if units==10 else "missing")
    state = client.get(url, headers=who["s"]).json()
    assert state["deadline"]
    assert state["payments"][1]["status"] == ("Released" if units==10 else "Held")
    balance = post(phase="balance", request_id=str(uuid4()), amount="800")
    if units == 10:
        assert balance.json()["remaining"] == 0
        assert balance.json()["payments"][-1]["status"] == "Released"
    else:
        assert balance.status_code == 409 and state["review"]
    assert float(client.get("/ledger",headers=who["r"]).json()["total_outstanding"]) == (0 if units==10 else units*100)
    monkeypatch.setattr("app.controllers.demo_payments.registration_mode",lambda:"production")
    assert post().status_code == 404


@pytest.mark.parametrize("total,first", [(432,200),(650,650)])
def test_legacy_ledger_matches_partial_and_full_payment(demo, total, first):
    from decimal import Decimal
    from sqlalchemy.orm import Session
    from app.models.core import Product
    client, engine, password = demo
    who = actors(client, engine, password)
    with Session(engine) as session:
        session.get(Product, who["product"]).price_per_pack = Decimal(total)/10
        session.commit()
    order, = client.post("/retailer/orders", headers=who["r"], json={
        "request_id":str(uuid4()), "items":[{"product_id":who["product"],"quantity":10}]
    }).json()
    oid = order["id"]
    _, aid = dispatch(client, engine, who, "payment", delivered=10, order_id=oid)
    statements(client, who, oid, aid, 10, 10, "correct","accepted")
    for amount in [first, total-first]:
        if not amount:
            continue
        body = dict(request_id=str(uuid4()), amount=str(amount), phase="balance", outcome="success")
        for _ in range(2):
            response = client.post(f"/demo/orders/{oid}/payments",headers=who["r"],json=body)
            assert response.is_success, response.text
        expected = total-first if amount==first else 0
        for headers in (who["r"], who["s"]):
            row=client.get("/ledger",headers=headers).json()["items"][0]
            assert Decimal(row["outstanding"])==expected
            assert row["status"]==("partially_paid" if expected else "paid")
            summary=client.get(f"/orders/{oid}/summary",headers=headers).json()
            assert Decimal(summary["balance"]["outstanding"])==expected
            assert Decimal(summary["balance"]["simulation_paid"])==total-expected

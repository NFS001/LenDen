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
    assert float(client.get("/ledger",headers=who["r"]).json()["total_outstanding"]) == units*100
    monkeypatch.setattr("app.controllers.demo_payments.registration_mode",lambda:"production")
    assert post().status_code == 404

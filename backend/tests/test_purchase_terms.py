from decimal import Decimal
from uuid import uuid4
import pytest
from test_workflows import login, driver_login, product, fulfil


@pytest.mark.parametrize("method", ["cash", "cod", "advance_cod", "online", "advance_credit", "credit"])
def test_settlement(demo, method, monkeypatch):
    offline = method == "cash"
    if offline:
        method = "advance_cod"
    client, _, password = demo
    retailer = login(demo, "retailer-a")
    supplier = login(demo, "supplier-a")
    driver = driver_login(demo)
    pid = product(demo, "DEMO-LIME").id
    assert client.put("/supplier/terms", headers=supplier, json=dict(credit_days=7, advance_percent=25)).is_success
    order = client.post("/retailer/orders", headers=retailer, json=dict(
        request_id=str(uuid4()), payment_method=method, items=[dict(product_id=pid, quantity=2)])).json()[0]
    assert order["credit_days"] == 7
    oid = order["id"]
    path = f"/orders/{oid}"
    assert client.get(path+"/summary", headers=login(demo, "retailer-b")).status_code == 404
    advance = dict(amount=240 if method=="online" else 60, outcome="success", phase="advance",
                   channel="Nagad", request_id=str(uuid4()))
    assert client.post("/demo"+path+"/payments", headers=retailer, json=advance).status_code == 409
    day = fulfil(demo, supplier, order, 2).json()["expected_delivery"]
    def route():
        return client.post("/supplier/delivery-plans", headers=supplier, json=dict(
            driver_id=1, area="Dhaka", capacity_packs=2, delivery_date=day, stops=[dict(order_id=oid)]))
    if method not in ("cod", "credit"):
        assert oid not in [r["order_id"] for r in client.get("/supplier/delivery-plans/eligible-orders", headers=supplier).json()]
        assert route().status_code == 409
        if offline:
            assert client.post("/retailer"+path+"/cash-advance", headers=retailer).is_success
            assert client.post("/demo"+path+"/payments", headers=retailer, json=advance).status_code == 409
            assert route().status_code == 409
            assert client.post("/supplier"+path+"/cash-advance",headers=supplier,json={"received":True}).is_success
        else:
            for _ in range(2):
                assert client.post("/demo"+path+"/payments", headers=retailer, json=advance).is_success
        for owner in (supplier, retailer):
            doc, = client.get("/payments/advance-invoices", headers=owner).json()
            assert doc["order_id"] == oid and doc["lines"] and not doc["final"]
            assert Decimal(doc["paid"]) == advance["amount"]
            assert Decimal(doc["due"]) == 240-advance["amount"]
        assert not client.get("/payments/advance-invoices", headers=login(demo, "retailer-b")).json()
    assert oid in [r["order_id"] for r in client.get("/supplier/delivery-plans/eligible-orders", headers=supplier).json()]
    assert route().is_success
    assert "payment" not in client.get("/driver"+path+"/summary", headers=driver).json()
    for stage in ("on_route", "arrived"):
        assert client.put("/driver"+path+"/delivery/status", headers=driver, json=dict(stage=stage)).is_success
    assert client.put("/driver"+path+"/delivery/location", headers=driver, json={"lat":23.7,"lng":90.4}).is_success
    def fleet():
        rows=client.get("/supplier/delivery-plans/suggestions", headers=supplier).json()["drivers"]
        return next(d for d in rows if d["id"]==1)
    assert fleet()["active"]["position"]["lat"]==23.7
    assert client.put("/driver"+path+"/delivery/proof", headers=driver, json=dict(
        otp=client.post("/retailer"+path+"/delivery/otp",headers=retailer).json()["code"], recipient="Shop owner", quantities=[dict(line_id=order["items"][0]["id"], product_id=pid, units=24)])).is_success
    assert client.get(path+"/summary",headers=retailer).json()["delivery"]["receipt_state"]=="ready"
    assert not fleet()["active"] and day not in fleet()["booked"]
    pending = client.post("/retailer"+path+"/invoice",headers=retailer,json={})
    assert pending.status_code == 409 and "confirm delivery" in pending.text
    if method=="advance_cod":
        from sqlalchemy.orm import Session
        from scripts.seed_admin import seed_admin
        with Session(demo[1]) as db:
            seed_admin(db, "admin@demo.lenden.invalid", password)
            db.commit()
        admin = login(demo, "admin")
        assert client.post("/driver"+path+"/cash",headers=driver,json=dict(amount=99)).json()["review"]
        assert client.get("/admin/cash-reviews",headers=admin).json()[0]["id"]==oid
        assert client.post("/admin"+path+"/cash-review",headers=admin,json=dict(reason="Count again")).is_success
    for _ in range(2):
        response=client.post("/retailer"+path+"/confirm-delivery", headers=retailer)
        assert response.is_success, response.text
    if method.endswith("cod"):
        data=dict(amount=240 if method=="cod" else 180)
        assert client.post(path+"/cash",headers=supplier,json=data).status_code==409
        assert client.post("/driver"+path+"/cash",headers=driver,json=data).is_success
        assert client.post(path+"/cash",headers=retailer,json=data).is_success
        assert client.post(path+"/cash",headers=supplier,json=data).is_success
    if method=="credit":
        from app.services import credit_policy
        from datetime import timedelta
        clock = credit_policy.now()
        monkeypatch.setattr(credit_policy, "now", lambda: clock + timedelta(days=25))
        report = client.get("/account/standing",headers=retailer).json()
        assert report["restricted"] and report["warning"]=="Critical overdue"
        assert client.post("/retailer/orders",headers=retailer,json=dict(
            request_id=str(uuid4()),payment_method="credit",items=[dict(product_id=pid,quantity=2)])).status_code==409
        monkeypatch.setattr(credit_policy, "now", lambda: clock)
    if method.endswith("credit"):
        assert client.post("/demo"+path+"/payments",headers=retailer,json=dict(
            advance, phase="balance", amount=240 if method=="credit" else 180,request_id=str(uuid4()))).is_success
    view=client.get(path+"/summary",headers=supplier).json()
    assert view["delivery"]["receipt_state"]=="confirmed"
    assert Decimal(view["balance"]["outstanding"])==0
    assert Decimal(view["invoice"]["paid_amount"])==0
    assert client.get("/account/standing",headers=retailer).json()["warning"]=="Up to date"


    if method in ("online","cod"):
        receipt=client.get("/retailer/returnable-receipts",headers=retailer).json()[0]
        case=client.post("/retailer/returns",headers=retailer,json=dict(receipt_id=receipt["receipt_id"],
            request_id=str(uuid4()), quantity=6, reason="Damaged",remedy="refund")).json()["id"]
        assert client.post(f"/supplier/returns/{case}/decision",headers=supplier,
            json=dict(decision="approve",reason="Damaged goods")).is_success
        assert client.post(f"/retailer/returns/{case}/handover",headers=retailer).is_success
        settle=f"/retailer/returns/{case}/settlement"
        body={"reference":"Refund received","method":"Nagad"}
        response=client.post(settle,headers=retailer,json=body)
        assert response.is_success,response.text
        assert client.post(settle,headers=retailer,json=body).status_code==409
        view=client.get(path+"/summary",headers=retailer).json()
        for role, headers in [("supplier",supplier), ("retailer",retailer)]:
            entry=next(r for r in client.get(f"/{role}/returns",headers=headers).json() if r["id"]==case)
            assert entry["refund_method"]=="Nagad" and Decimal(entry["refund_amount"])==60
        assert Decimal(view["balance"]["refunded"])==60
        assert Decimal(view["balance"]["outstanding"])==0
        assert Decimal(view["invoice"]["net_total"])==180
        assert not view["payment"]["phase"]
    if method=="advance_credit":
        from sqlalchemy.orm import Session
        from scripts.seed_admin import seed_admin
        with Session(demo[1]) as db:
            seed_admin(db, "admin@demo.lenden.invalid", password)
            db.commit()
        admin=login(demo,"admin")
        case=client.post(path+"/complaints",headers=retailer,json=dict(description="Half missing",
             shortage=dict(line_id=order["items"][0]["id"],product_id=pid,missing=12))).json()["complaint_id"]
        base=f"/supplier/complaints/{case}"
        assert client.post(base+"/ask-driver",headers=supplier).is_success
        assert client.get("/driver/quantity-checks",headers=driver).json()[0]["case"]==case
        assert client.post(f"/driver/quantity-checks/{case}",headers=driver,json={"units":24,"note":"Counted together"}).is_success
        assert client.post(base+"/escalate",headers=supplier,json={"reason":"Check receipt"}).is_success
        def rating():
            return client.get("/account/standing",headers=retailer).json()["rating"]
        assert rating()==100
        for action,score in [("verify",50),("overturn",100)]:
            result=client.post(f"/admin/complaints/{case}/quantity",headers=admin,
                json=dict(action=action,reason="Reviewed separate evidence"))
            assert result.is_success,result.text
            assert rating()==score


def test_gateway_preparation(monkeypatch):
    from app.services.sslcommerz import Sandbox, matches_validation
    monkeypatch.delenv("SSLCOMMERZ_STORE_PASSWORD", raising=False)
    assert Sandbox.configured() is None
    valid = dict(status="VALID", amount="60.00", currency="BDT", risk_level="0", val_id="v", tran_id="t")
    expected = dict(validation_id="v",transaction_id="t",amount=Decimal(60))
    assert matches_validation(valid, **expected)
    for key in valid:
        assert not matches_validation({**valid, key:"wrong"}, **expected)

from decimal import Decimal
from uuid import uuid4
import pytest
from test_workflows import login, driver_login, product, fulfil


@pytest.mark.parametrize("method", ["short","paidshort","legacy","matchedshort","partial", "cash", "cod", "advance_cod", "online", "advance_credit", "credit"])
def test_settlement(demo, method, monkeypatch):
    scenario = method
    if scenario in ("short","legacy","matchedshort"):
        method="advance_cod"
    if scenario=="paidshort":
        method="online"
    partial = method=="partial"
    if partial: method="cod"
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
            statement = client.get("/ledger/business/statement", headers=owner).json()
            pending = statement["pending"]
            assert Decimal(pending["cash" if offline else "held"]) == advance["amount"]
            assert Decimal(pending["remaining"]) == 240 - advance["amount"]
            if owner == supplier:
                assert sum(Decimal(str(r["flow"])) for r in statement["entries"]
                           if r["order"] == oid) == (60 if offline else 0)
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
    route_id = client.get("/driver/routes", headers=driver).json()[0]["id"]
    def driver_receipt():
        stops = client.get(f"/driver/routes/{route_id}", headers=driver).json()["stops"]
        return next(s for s in stops if s["order_id"] == oid)["receipt_state"]
    assert driver_receipt() == "ready"
    for party in (retailer, supplier):
        contact = client.get(path+"/summary", headers=party).json()
        assert contact["driver_phone"]
        assert contact["can_message_driver"]
    assert not fleet()["active"] and day not in fleet()["booked"]
    if scenario in ("short","paidshort","legacy","matchedshort"):
        if scenario=="paidshort":
            assert client.post("/retailer"+path+"/confirm-delivery", headers=retailer).is_success
        else:
            assert client.post(path+"/cash",headers=retailer,json={"amount":180}).is_success
            if scenario=="matchedshort":
                assert client.post("/driver"+path+"/cash",headers=driver,json={"amount":180}).is_success
        count=dict(line_id=order["items"][0]["id"],product_id=pid,missing=2)
        result=client.post(path+"/complaints",headers=retailer,json=dict(description="Two missing",
            shortage=None if scenario=="legacy" else count))
        assert result.is_success,result.text
        root="/complaints/"+str(result.json()["complaint_id"])
        if scenario=="legacy":
            existing=client.post(f"/retailer/order-lines/{count['line_id']}/receipt",headers=retailer,
                json=dict(product_id=pid,units=22))
            assert existing.is_success,existing.text
            assert client.post("/retailer"+root+"/count",headers=retailer,json=count).is_success
        if scenario in ("short","legacy"):
            from sqlalchemy.orm import Session
            from scripts.seed_admin import seed_admin
            with Session(demo[1]) as db:
                seed_admin(db, "admin@demo.lenden.invalid", password)
                db.commit()
            admin=login(demo,"admin")
            queue=client.get("/admin/payment-discrepancies",headers=admin).json()
            assert queue[0]["id"]==oid and Decimal(queue[0]["held"])==60
            cash=client.get("/driver/routes",headers=driver).json()[0]["cash"][0]
            assert cash["needs_driver"] and Decimal(cash["amount"])==180
        def settle():
            return client.post("/retailer"+root+"/settle",headers=retailer,json={"received":22})
        assert settle().status_code==409
        if scenario=="legacy":
            assert client.post("/supplier"+root+"/escalate",headers=supplier,json={"reason":"Check proof"}).is_success
            approved=client.post("/admin"+root+"/quantity",headers=admin,
                json={"action":"supplier","reason":"Count verified"})
            assert approved.is_success,approved.text
        for user,units,ok in ([] if scenario=="legacy" else [(login(demo,"supplier-b"),22,404),(supplier,23,409),(supplier,22,200)]):
            response=client.post("/supplier"+root+"/approve-shortage",headers=user,json={"received":units})
            assert response.status_code==ok,response.text
        assert client.post(root+"/decisions",headers=retailer,json=dict(status="resolved",reason="close claim")).status_code==409
        response=settle()
        assert response.is_success,response.text
        assert settle().status_code==409
        if scenario in ("short","legacy"):
            snap=client.get(path+"/summary",headers=retailer).json()
            assert Decimal(snap["payment"]["held"])==0
            assert Decimal(snap["balance"]["outstanding"])==160
            response=client.post("/driver"+path+"/cash",headers=driver,json={"amount":180})
            assert response.is_success and not response.json()["review"],response.text
        for role,user in (("retailer",retailer),("supplier",supplier)):
            snap=client.get(path+"/summary",headers=user).json()
            assert Decimal(snap["adjustment"]["refund"])==20
            assert Decimal(snap["balance"]["outstanding"])==0
            assert Decimal(client.get("/ledger",headers=user).json()["total_outstanding"])==0
            bill,=client.get(f"/{role}/invoices",headers=user).json()["items"]
            assert Decimal(bill["shortage_refund"])==20
            entries=client.get("/ledger/business/statement",headers=user).json()["entries"]
            assert len([e for e in entries if e["kind"]=="Refund" and e["order"]==oid])==1
            assert Decimal(bill["paid_amount"])==220 and Decimal(bill["balance_due"])==0
        receipts=client.get("/retailer"+path+"/receipts",headers=retailer).json()
        assert len(receipts)==1 and receipts[0]["units"]==22
        if scenario=="short":
            assert client.get("/admin/payment-discrepancies",headers=admin).is_success
        for _ in range(2):
            assert client.post("/retailer"+path+"/refund-received",headers=retailer).is_success
        assert client.get(path+"/summary",headers=supplier).json()["adjustment"]["received_at"]
        if scenario!="paidshort":
            assert client.post(path+"/cash",headers=supplier,json={"amount":180}).is_success
            for party in (retailer, supplier):
                contact = client.get(path+"/summary", headers=party).json()
                assert contact["driver_phone"] and not contact["can_message_driver"]
        return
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
    assert driver_receipt() == "confirmed"
    def assert_balance(expected):
        for role, user in (("retailer", retailer), ("supplier", supplier)):
            snapshot = client.get(path+"/summary", headers=user).json()
            assert Decimal(snapshot["payment"]["remaining"]) == expected
            assert Decimal(snapshot["payment"]["held"]) == 0
            assert Decimal(snapshot["balance"]["outstanding"]) == expected
            assert Decimal(client.get("/ledger",headers=user).json()["total_outstanding"]) == expected
            bill, = client.get(f"/{role}/invoices",headers=user).json()["items"]
            assert Decimal(bill["balance_due"]) == expected
            assert Decimal(bill["paid_amount"]) == 240 - expected

    assert_balance(0 if method=="online" else 180 if method.startswith("advance") else 240)
    if method == "advance_credit":
        # Recreate an older invoice with an unlinked held advance.
        from sqlalchemy import select
        from sqlalchemy.orm import Session
        from app.models.invoicing import PaymentRecord
        from app.controllers.demo_payments import reconcile_held
        with Session(demo[1]) as db, db.begin():
            row = db.scalar(select(PaymentRecord).filter_by(supplier_order_id=oid))
            row.invoice_id = row.reconciled_at = None
        waiting = client.get(path+"/summary", headers=retailer).json()["payment"]
        assert waiting["review"] and not waiting["phase"] and waiting["held"] == 60
        with Session(demo[1]) as db, db.begin():
            reconcile_held(db)
            reconcile_held(db)
        assert_balance(180)
    if not method.endswith("cod"):
        assert "cash" not in client.get(path+"/summary",headers=retailer).json()
        assert client.post(path+"/cash",headers=retailer,json={"amount":1}).status_code == 409
        assert client.post("/driver"+path+"/cash",headers=driver,json={"amount":1}).status_code == 409
    if method.endswith("cod"):
        assert client.post(path+"/cash",headers=retailer,json={"amount":0}).status_code == 422
        assert client.post(path+"/cash",headers=retailer,json={"amount":241}).status_code == 409
        data=dict(amount=100,partial=True) if partial else dict(amount=240 if method=="cod" else 180)
        assert client.post(path+"/cash",headers=supplier,json=data).status_code==409
        if partial:
            assert client.post(path+"/cash",headers=retailer,json=data).is_success
            assert_balance(240)
        assert client.post("/driver"+path+"/cash",headers=driver,json=data).is_success
        statement=client.get("/ledger/business/statement",headers=supplier).json()
        assert any(r["order"]==oid and Decimal(r["driver"])==data["amount"] for r in statement["cash"])
        assert client.post(path+"/cash",headers=retailer,json=data).is_success
        assert_balance(140 if partial else 0)
        assert client.post(path+"/cash",headers=supplier,json=data).is_success
        assert client.post("/delivery/messages",headers=retailer,json={"order":oid}).status_code==404
        from sqlalchemy import text
        with demo[1].connect() as db:
            assert not db.scalar(text("select count(*) from delivery_messages where order_id=:oid"),dict(oid=oid))
        if partial:
            view=client.get(path+"/summary",headers=retailer).json()
            assert Decimal(view["balance"]["outstanding"])==140 and view["payment"]["phase"]=="balance"
            assert client.post("/demo"+path+"/payments",headers=retailer,json=dict(
                advance,phase="balance",amount=140,request_id=str(uuid4()))).is_success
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
        due = 240 if method=="credit" else 180
        payment = dict(advance, phase="balance", amount=80,request_id=str(uuid4()))
        for _ in range(2):
            assert client.post("/demo"+path+"/payments",headers=retailer,json=payment).is_success
        assert_balance(due-80)
        assert client.post("/demo"+path+"/payments",headers=retailer,json=dict(
            payment,amount=due,request_id=str(uuid4()))).status_code==409
        assert client.post("/demo"+path+"/payments",headers=retailer,json=dict(
            payment,amount=due-80,request_id=str(uuid4()))).is_success
    assert_balance(0)
    view=client.get(path+"/summary",headers=supplier).json()
    assert view["delivery"]["receipt_state"]=="confirmed"
    assert Decimal(view["balance"]["outstanding"])==0
    assert Decimal(view["invoice"]["verified_paid"]) == 0
    assert Decimal(view["invoice"]["paid_amount"]) == 240
    for role, owner in (("retailer", retailer), ("supplier", supplier)):
        page = client.get(f"/{role}/invoices?status=paid", headers=owner).json()
        bill, = page["items"]
        assert bill["status"] == "paid" and Decimal(bill["balance_due"]) == 0
        assert Decimal(bill["paid_amount"]) == 240
        assert not any(map(Decimal, client.get("/ledger/business/statement", headers=owner).json()["pending"].values()))
    assert client.get("/account/standing",headers=retailer).json()["warning"]=="Up to date"


    for user in [supplier,retailer]:
        statement=client.get("/ledger/business/statement",headers=user).json()
        assert any(r["order"]==oid for r in statement["entries"])
    if method in ("online","cod"):
        receipt=client.get("/retailer/returnable-receipts",headers=retailer).json()[0]
        case=client.post("/retailer/returns",headers=retailer,json=dict(receipt_id=receipt["receipt_id"],
            request_id=str(uuid4()), quantity=6, reason="Damaged",remedy="refund")).json()["id"]
        assert client.post(f"/supplier/returns/{case}/decision",headers=supplier,
            json=dict(decision="approve",reason="Damaged goods")).is_success
        assert client.post(f"/retailer/returns/{case}/handover",headers=retailer).is_success
        settle=f"/retailer/returns/{case}/settlement"
        body={"reference":"Refund received","method":"Nagad"}
        ack=f"/retailer/returns/{case}/refund-received"
        assert client.post(ack,headers=retailer).status_code==409
        response=client.post(settle,headers=retailer,json=body)
        assert client.post(ack,headers=retailer).is_success
        assert client.post(ack,headers=retailer).is_success
        assert response.is_success,response.text
        assert client.post(settle,headers=retailer,json=body).status_code==409
        view=client.get(path+"/summary",headers=retailer).json()
        for role, headers in [("supplier",supplier), ("retailer",retailer)]:
            entry=next(r for r in client.get(f"/{role}/returns",headers=headers).json() if r["id"]==case)
            assert entry["refund_method"]=="Nagad" and Decimal(entry["refund_amount"])==60
        assert Decimal(view["balance"]["refunded"])==60
        assert Decimal(view["balance"]["outstanding"])==0
        assert Decimal(view["invoice"]["net_total"])==180
        assert Decimal(view["invoice"]["paid_amount"]) == 180
        assert Decimal(view["invoice"]["balance_due"]) == 0
        assert not view["payment"]["phase"]
    if method=="advance_credit" or offline:
        from sqlalchemy.orm import Session
        from scripts.seed_admin import seed_admin
        with Session(demo[1]) as db:
            seed_admin(db, "admin@demo.lenden.invalid", password)
            db.commit()
        admin=login(demo,"admin")
        import io,base64
        from PIL import Image
        image=io.BytesIO()
        Image.new("RGB",(10,10)).save(image,"PNG")
        photo={"image":base64.b64encode(image.getvalue()).decode()}
        bad = client.post(path+"/complaints", headers=retailer,
                          json={"description": "Damaged goods", "photo": "not-a-photo"})
        assert bad.status_code == 422
        payload = {} if offline else {"photo": photo["image"]}
        case=client.post(path+"/complaints",headers=retailer,json=dict(description="Half missing", **payload,
             shortage=dict(line_id=order["items"][0]["id"],product_id=pid,missing=12))).json()["complaint_id"]
        base=f"/supplier/complaints/{case}"
        proof=client.get(f"/complaints/{case}/quantity",headers=supplier).json()
        upload = f"/complaints/{case}/photo"
        assert client.post(upload, headers=supplier, json=photo).status_code == 403
        if offline:
            assert client.post(upload, headers=retailer, json=photo).is_success
            proof = client.get(f"/complaints/{case}/quantity", headers=supplier).json()
        assert list(proof["photos"]) == ["retailer"]
        assert base64.b64decode(proof["photos"]["retailer"]).startswith(bytes([255,216]))
        assert client.post(upload, headers=retailer, json=photo).status_code == 409
        assert client.get(f"/complaints/{case}/quantity",headers=login(demo,"supplier-b")).status_code==404
        assert proof["otp_verified"] and proof["review"]["proof"]==24 and Decimal(proof["review"]["amount"])==120
        assert client.get(f"/complaints/{case}/quantity",headers=login(demo,"retailer-b")).status_code==404
        if not offline:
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


def test_recover(demo):
    client=demo[0]
    headers=login(demo,"retailer-a")
    key=client.post("/account/recovery-key",headers=headers).json()["key"]
    body=dict(identifier="retailer-a@demo.lenden.invalid",code=key,password="ChangedSecret-456")
    assert client.post("/auth/reset-password",json=dict(body,code="00000000")).status_code==400
    assert client.post("/auth/reset-password",json=body).is_success
    assert client.get("/account/standing",headers=headers).status_code==401
    assert client.post("/auth/reset-password",json=body).status_code==400


def test_driver_recovery(demo):
    client=demo[0]
    headers=driver_login(demo)
    key=client.post("/driver/recovery-key",headers=headers).json()["key"]
    body=dict(identifier="01700000001",driver=True,code=key,password="ChangedSecret-456")
    assert client.post("/auth/reset-password",json=body).is_success
    assert client.get("/driver/routes",headers=headers).status_code==401
    assert client.post("/driver/login",json=dict(phone=body["identifier"],password=body["password"])).is_success


def test_exact_pack_offer(demo):
    from datetime import datetime,timezone,timedelta
    c=demo[0]
    supplier=login(demo,"supplier-a")
    buyer=login(demo,"retailer-a")
    pid=product(demo,"DEMO-LIME").id
    fields=dict(label="Exact price",code="FIXED",percent_off=1,minimum_packs=2,
                expires_at=(datetime.now(timezone.utc)+timedelta(days=2)).isoformat())
    path=f"/supplier/products/{pid}/promotions"
    assert c.post(path,headers=supplier,json=dict(fields,fixed_price=140)).status_code==422
    result=c.post(path,headers=supplier,json=dict(fields,fixed_price="93.23"))
    assert result.status_code==201,result.text
    order=c.post("/retailer/orders",headers=buyer,json=dict(request_id=str(uuid4()),payment_method="cod",
                 items=[dict(product_id=pid,quantity=2)])).json()[0]
    line=order["items"][0]
    assert line["unit_price"]=="93.23" and Decimal(line["list_price"])==120
    assert line["offer_label"]=="Exact price"


def test_recovery_codes(demo,monkeypatch):
    from app.controllers import recovery
    lookup=[]
    monkeypatch.setenv("RECOVERY_EMAIL_URL","https://example.invalid")
    monkeypatch.setenv("RECOVERY_TOKEN","test")
    monkeypatch.setattr(recovery,"deliver",lambda url,target,code: lookup.append(code))
    client=demo[0]
    identity=dict(identifier="retailer-a@demo.lenden.invalid")
    for _ in range(2):
        assert client.post("/auth/recovery",json=identity).is_success
    assert len(lookup)==1
    body=dict(identity,code=lookup[0],password="NewPassForTests98")
    assert client.post("/auth/reset-password",json=body).is_success
    assert client.post("/auth/reset-password",json=body).status_code==400


def test_admin_key_cross_mode(demo):
    from scripts.seed_admin import seed_admin
    from sqlalchemy.orm import Session
    client,db,password=demo
    with Session(db) as session:
        seed_admin(session,"admin@demo.lenden.invalid",password)
        session.commit()
    auth=login(demo,"admin")
    key=client.post("/account/recovery-key",headers=auth).json()["key"]
    assert client.post("/auth/reset-password",json=dict(identifier="admin@demo.lenden.invalid",
        code=key,password="NewAdminPass456")).is_success


def test_priced_shop_statement(demo):
    c=demo[0]
    buyer=login(demo,"retailer-a")
    row=c.post("/inventory/items",headers=buyer,json=dict(name="Local salt",unit="piece",opening=10,unit_price=20))
    assert row.is_success,row.text
    path="/inventory/items/"+str(row.json()["item_id"])
    assert c.post(path+"/sales",headers=buyer,json=dict(quantity=3,unit_price=25)).is_success
    assert c.post(path+"/external-purchases",headers=buyer,json=dict(quantity=2,unit_price=21)).is_success
    snapshot=c.get("/ledger/business/statement",headers=buyer).json()
    prices={r["kind"]:r for r in snapshot["entries"] if r["name"]=="Local salt"}
    assert Decimal(prices["Sales"]["profit"])==15
    assert Decimal(prices["Outside purchases"]["flow"])==-42
    assert Decimal(next(r["value"] for r in snapshot["stock"] if r["name"]=="Local salt"))==189


@pytest.mark.parametrize("invoiced",[False,True])
def test_multiple_missing_lines(demo,invoiced):
    from test_workflows import SUPPLIER, fulfil_payload
    c=demo[0]
    shop,seller=login(demo,"retailer-a"),login(demo,"supplier-a")
    driver=driver_login(demo)
    items=[dict(product_id=product(demo,sku).id,quantity=2) for sku in ("DEMO-LIME","DEMO-ORANGE")]
    order=c.post("/retailer/orders",headers=shop,json=dict(request_id=str(uuid4()),payment_method="cod",items=items)).json()[0]
    oid=order["id"]
    path=f"/orders/{oid}"
    assert c.get("/workspace/actions",headers=seller).json()["Incoming orders"]
    terms=fulfil_payload(order,2)
    terms["items"]=[dict(item_id=i["id"],confirmed_packs=2) for i in order["items"]]
    day=c.post(SUPPLIER+f"/{oid}/fulfilment",headers=seller,json=terms).json()["expected_delivery"]
    assert c.post("/supplier/delivery-plans",headers=seller,json=dict(driver_id=1,area="Dhaka",capacity_packs=4,
        delivery_date=day,stops=[dict(order_id=oid)])).is_success
    for stage in ("on_route","arrived"):
        assert c.put("/driver"+path+"/delivery/status",headers=driver,json=dict(stage=stage)).is_success
    quantities=[dict(line_id=i["id"],product_id=i["product_id"],units=24 if i["product_id"]==items[0]["product_id"] else 12)
                for i in order["items"]]
    otp=c.post("/retailer"+path+"/delivery/otp",headers=shop).json()["code"]
    assert c.put("/driver"+path+"/delivery/proof",headers=driver,json=dict(otp=otp,recipient="Shop owner",quantities=quantities)).is_success
    if invoiced:
        assert c.post("/retailer"+path+"/confirm-delivery",headers=shop).is_success
    missing=[dict(line_id=i["line_id"],product_id=i["product_id"],missing=2) for i in quantities]
    def report(rows):
        return c.post(path+"/complaints",headers=shop,json=dict(description="Both products short",shortages=rows))
    assert report(missing*2).status_code==422
    cid=report(missing).json()["complaint_id"]
    root=f"/complaints/{cid}"
    counts=[row["units"]-2 for row in quantities]
    data=dict(received=counts[0],counts=counts)
    assert c.post("/supplier"+root+"/approve-shortage",headers=seller,json=dict(received=counts[0])).status_code==409
    assert c.post("/supplier"+root+"/approve-shortage",headers=seller,json=data).is_success
    response=c.post("/retailer"+root+"/settle",headers=shop,json=data)
    assert response.is_success,response.text
    assert sorted(r["units"] for r in c.get("/retailer"+path+"/receipts",headers=shop).json())==[10,22]
    for user in (shop,seller):
        view=c.get(path+"/summary",headers=user).json()
        assert Decimal(view["invoice"]["net_total"])==Decimal("377.50")
        assert Decimal(view["balance"]["outstanding"])==Decimal("377.50")
        assert Decimal(view["collect"])==Decimal("377.50")
        assert c.get("/workspace/actions",headers=user).json()["Outstanding invoices"]

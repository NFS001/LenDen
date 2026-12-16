from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.core.auth import create_access_token
from app.models.core import Business
from app.services.activity import sweep_activity
from test_workflows import login, place


def administrator(engine):
    with Session(engine) as db, db.begin():
        row=Business(name="Reviewer", email="review@test.local", role="admin", verified=True,
                     registration_mode="demo", password_hash="disabled")
        db.add(row)
        db.flush()
        return {"Authorization":"Bearer "+create_access_token(row)}


def test_inbox_permissions_and_history(demo):
    client,engine,_=demo
    r=login(demo,"retailer-a")
    s=login(demo,"supplier-a")
    other=login(demo,"supplier-b")
    admin=administrator(engine)
    order=place(demo,r,"DEMO-LIME",4)
    data=client.get("/activity",headers=s).json()
    alert=next(a for a in data["items"] if a["order_id"]==order["id"])
    assert alert["title"]=="New order" and not alert["seen"]
    assert data["tasks"]["incoming"]>=1
    mark = lambda account, page: client.put("/activity/read", headers=account, json={"seen": True, "page": page})
    assert mark(other, "incoming").status_code == 200
    assert mark(s, "invoices").status_code == 200
    assert not next(a for a in client.get("/activity", headers=s).json()["items"] if a["id"] == alert["id"])["seen"]
    assert mark(s, "incoming").json()["changed"] >= 1
    assert mark(s, "incoming").json()["changed"] == 0
    body={"id":alert["id"],"seen":True}
    assert client.put("/activity/read",headers=other,json=body).status_code==404
    assert client.put("/activity/read",headers=s,json=body).status_code==200
    assert client.put("/activity/preferences",headers=s,json={"security":False}).status_code==422
    assert client.put("/activity/preferences",headers=s,json={"orders":False}).status_code==200
    new=place(demo,r,"DEMO-LIME",4)
    assert not any(a["order_id"]==new["id"] for a in client.get("/activity",headers=s).json()["items"])
    assert client.get("/admin/activity",headers=s).status_code==403
    assert client.get("/admin/accounts",headers=r).status_code==403
    for user in client.get("/admin/accounts",headers=admin).json()["users"]:
        kind="driver" if user["role"]=="driver" else "business"
        path=f"/admin/accounts/{kind}/{user['id']}"
        assert client.get(path,headers=s).status_code==403
        assert "events" in client.get(path,headers=admin).json()
    assert client.get("/admin/activity?q=order%20placed",headers=admin).json()
    with Session(engine) as db, db.begin():
        sweep_activity(db)
        count=db.scalar(text("SELECT count(*) FROM notices"))
        sweep_activity(db)
        assert count==db.scalar(text("SELECT count(*) FROM notices"))


def test_access_and_revocation(demo):
    client,engine,_=demo
    admin=administrator(engine)
    with Session(engine) as db, db.begin():
        owner=db.scalar(select(Business).filter_by(email="retailer-a@demo.lenden.invalid"))
        staff=Business(name="Shop assistant",email="staff@test.local",password_hash=owner.password_hash,
                       verified=True,represents_id=owner.id,staff_active=True,registration_mode="demo",role="retailer")
        db.add(staff)
        db.flush()
        url=f"/admin/accounts/business/{staff.id}"
    def sign_in():
        result=client.post("/auth/login",json={"email":"staff@test.local","password":demo[2]})
        return {"Authorization":"Bearer "+result.json()["access_token"]}
    user=sign_in()
    assert client.get("/inventory/items",headers=user).status_code==200
    assert client.post(url,headers=admin,json={"action":"permissions","permissions":["orders"],"reason":"Change of duty"}).status_code==200
    assert client.get("/inventory/items",headers=user).status_code==401
    new=sign_in()
    assert client.get("/inventory/items",headers=new).status_code==403
    for action in ("suspend","reinstate","revoke"):
        assert client.post(url,headers=admin,json={"action":action,"reason":"Access review"}).status_code==200
        assert client.get("/activity",headers=new).status_code==401
    assert client.get("/activity",headers=sign_in()).status_code==200



def test_flag_review_is_recorded_once(demo):
    from app.services.activity import audit
    client,engine,_=demo
    admin=administrator(engine)
    with Session(engine) as db, db.begin():
        owner=db.scalar(select(Business).filter_by(email="retailer-a@demo.lenden.invalid"))
        for _ in range(5):
            audit(db,("anonymous","Unauthenticated"),"Login failed",f"Business {owner.id}",{})
    row=client.get("/admin/activity?flagged=true",headers=admin).json()[0]
    assert row["flag"]=="Repeated failed sign-ins"
    path=f"/admin/activity/{row['id']}/review"
    data={"reason":"Checked with proprietor"}
    assert client.post(path,headers=login(demo,"retailer-a"),json=data).status_code==403
    assert client.post(path,headers=admin,json=data).status_code==200
    assert client.post(path,headers=admin,json=data).status_code==409
    assert row["id"] not in [r["id"] for r in client.get("/admin/activity?flagged=true",headers=admin).json()]


def test_fractional_reorder_notices_follow_inventory_and_visibility(demo):
    from decimal import Decimal
    from app.controllers.inventory import alerts
    from app.models.core import Product
    from app.models.inventory import StockBalance, StockMovement

    _, engine, _ = demo
    with Session(engine) as db:
        owner = db.scalar(select(Business).filter_by(email="retailer-a@demo.lenden.invalid"))
        product = db.scalar(select(Product).filter_by(sku="DEMO-LIME"))
        product.lead_time_days = 1
        stock = db.scalar(select(StockBalance).filter_by(store_id=str(owner.id), sku_id=str(product.id)))
        db.query(StockMovement).filter_by(item_id=stock.item_id).delete()
        db.add(StockMovement(item_id=stock.item_id, movement_type="sale", quantity_change=Decimal("-1.5")))

        def check(expected):
            db.flush()
            assert any(a["item_id"] == stock.item_id for a in alerts(db, owner, None)) == expected
            sweep_activity(db)
            count = db.scalar(text("SELECT count(*) FROM notices WHERE recipient=:owner AND dedup=:key"),
                              dict(owner=owner.id, key=f"low:{stock.item_id}"))
            assert count == int(expected)

        for unit in ("kg", "litre"):
            product.unit = stock.unit = unit
            stock.quantity = Decimal("1.750")
            check(False)
            stock.quantity = Decimal("1.500")
            check(True)
            stock.quantity = Decimal("1.499")
            check(True)
        product.unit = stock.unit = "piece"
        stock.quantity = Decimal("3")
        check(False)
        stock.quantity = Decimal("2")
        check(True)
        stock.quantity = Decimal("1")
        check(True)
        product.available_packs = 0
        check(True)
        assert db.scalar(text("SELECT title FROM notices WHERE recipient=:owner AND dedup=:key"),
                         dict(owner=owner.id, key=f"low:{stock.item_id}")) == "Low stock"
        product.supplier.suspended = True
        check(False)
        product.supplier.suspended = False
        product.brand.verified = False
        check(False)

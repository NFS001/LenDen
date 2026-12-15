from datetime import datetime, timedelta, timezone
from uuid import uuid4
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.core import Business, Offer
from test_workflows import login, place, product
from test_analytics_heatmap import _seed_stock_movement


def test_campaign_area_schedule_checkout_and_reporting(demo):
    client, engine, _ = demo
    supplier = login(demo, "supplier-a")
    a, b = login(demo, "retailer-a"), login(demo, "retailer-b")
    lime = product(demo, "DEMO-LIME")
    with Session(engine) as db, db.begin():
        for alias, area in [("retailer-a","Banani"), ("retailer-b","Gulshan")]:
            db.scalar(select(Business).filter_by(email=alias+"@demo.lenden.invalid")).area = area
    url = f"/supplier/products/{lime.id}/promotions"
    now = datetime.now(timezone.utc)
    body = dict(code="LOCAL20", label="Banani", target_areas=["Bonani"], percent_off=20,
                minimum_packs=4, expires_at=(now+timedelta(days=7)).isoformat())
    assert client.post(url, headers=supplier, json={**body,"target_areas":["Unknown"]}).status_code == 422
    created = client.post(url, headers=supplier, json=body)
    assert created.status_code == 201, created.text
    offer_id = created.json()["id"]
    later = client.post(url, headers=supplier, json={**body,"code":"LATER",
        "starts_at":(now+timedelta(days=2)).isoformat(), "target_areas":["Banani","Gulshan"]})
    assert later.status_code == 201
    for who, eligible in [(a,True),(b,False)]:
        detail = client.get(f"/catalogue/products/{lime.id}", headers=who).json()
        codes = [o["code"] for o in detail["offers"]]
        assert ("LOCAL20" in codes) == eligible and "LATER" not in codes
        line = place(demo,who,"DEMO-LIME",4)["items"][0]
        assert line["unit_price"] == ("96.00" if eligible else "108.00")
    stale = client.post("/retailer/orders", headers=b, json={
        "request_id": str(uuid4()),
        "items": [{"product_id": lime.id, "quantity": 4, "expected_unit_price": "96.00"}],
    })
    assert stale.status_code == 409
    assert client.put(f"{url}/{offer_id}", headers=supplier, json={**body, "target_areas": []}).status_code == 409
    report = f"/supplier/analytics/campaigns/{offer_id}"
    assert client.get(report,headers=a).status_code == 403
    assert client.get(report,headers=login(demo,"supplier-b")).status_code == 404
    results = client.get(report,headers=supplier).json()
    assert results["packs_ordered"] == 4 and results["participating_shops"] == 1
    assert results["units_during"] is None
    with Session(engine) as db, db.begin():
        db.get(Offer,offer_id).starts_at = now-timedelta(days=2)
        for shop in db.scalars(select(Business).where(Business.role=="retailer").limit(2)):
            shop.area = "Banani"
            _seed_stock_movement(db,shop.id,lime.id,"sale",-2,now-timedelta(days=3))
            _seed_stock_movement(db,shop.id,lime.id,"sale",-4,now-timedelta(hours=1))
    results = client.get(report,headers=supplier).json()
    assert results["matched_areas"] == ["Banani"] and results["units_before"] >= 4
    assert results["units_during"] >= 8
    assert client.delete(url+f"/{offer_id}",headers=supplier).status_code == 204
    assert client.get(report,headers=supplier).json()["status"] == "ended"

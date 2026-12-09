from datetime import datetime, timedelta, timezone
from decimal import Decimal

from test_workflows import fulfil, login, place, product


def test_supplier_updates_feed_catalogue_and_checkout(demo):
    client = demo[0]
    supplier = login(demo, "supplier-a")
    other = login(demo, "supplier-b")
    buyer = login(demo, "retailer-a")
    path = "/supplier/products"
    fields = dict(brand_id=product(demo, "DEMO-LIME").brand_id, sku="NEW-SOAP", name="Soap",
                  category="Personal care", pack_label="6 x 100g", units_per_pack=6,
                  price_per_pack="100.00", available_packs=15, minimum_packs=2, lead_time_days=1,
                  service_area="Dhaka")
    assert client.post(path, headers=buyer, json=fields).status_code == 403
    assert client.post(path, headers=supplier, json=dict(fields, price_per_pack="-1")).status_code == 422
    created = client.post(path, headers=supplier, json=fields)
    assert created.status_code == 201, created.text
    assert client.post(path, headers=supplier, json=fields).status_code == 409
    url = f"{path}/{created.json()['id']}"
    assert client.put(url, headers=other, json=fields).status_code == 404
    assert client.put(url, headers=supplier, json=dict(fields, price_per_pack="120.00")).status_code == 200
    promo = dict(code="SOAP25", label="Soap deal", percent_off="25.00", minimum_packs=3,
                 expires_at=(datetime.now(timezone.utc) + timedelta(days=1)).isoformat())
    assert client.post(url + "/promotions", headers=other, json=promo).status_code == 404
    assert client.post(url + "/promotions", headers=supplier, json=promo).status_code == 201
    shown = client.get("/catalogue/products?search=NEW-SOAP", headers=buyer).json()["items"]
    assert Decimal(shown[0]["price_per_pack"]) == 120
    assert Decimal(place(demo, buyer, "NEW-SOAP", 2)["requested_total"]) == 240
    assert Decimal(place(demo, buyer, "NEW-SOAP", 3)["requested_total"]) == 270


def test_delivery_plan_capacity_ownership_and_adjustment(demo):
    client = demo[0]
    owner = login(demo, "supplier-a")
    outsider = login(demo, "supplier-b")
    buyer = login(demo, "retailer-a")
    first = place(demo, buyer, "DEMO-LIME", 2)
    second = place(demo, buyer, "DEMO-ORANGE", 1)
    confirmed = fulfil(demo, owner, first, 2)
    assert confirmed.status_code == 200, confirmed.text
    first = confirmed.json()
    assert fulfil(demo, owner, second, 1).status_code == 200
    stops = [dict(order_id=first["id"], latitude=23.01, longitude=90),
             dict(order_id=second["id"], latitude=23.1, longitude=90, priority=True)]
    fields = dict(driver_reference="driver-demo", delivery_date=first["expected_delivery"], area="Dhaka",
                  capacity_packs=3, start_lat=23, start_lng=90, stops=stops)
    path = "/supplier/delivery-plans"
    assert client.post(path, headers=outsider, json=fields).status_code == 404
    assert client.post(path, headers=owner, json=dict(fields, capacity_packs=2)).status_code == 422
    assert client.post(path, headers=owner, json=dict(fields, area="Another area")).status_code == 422
    assert client.post(path, headers=owner, json=dict(fields, delivery_date="2000-01-01")).status_code == 409
    response = client.post(path, headers=owner, json=fields)
    assert response.status_code == 201, response.text
    plan = response.json()
    assert [stop["order_id"] for stop in plan["stops"]] == [second["id"], first["id"]]
    assert client.post(path, headers=owner, json=fields).status_code == 409
    url = f"{path}/{plan['id']}"
    assert client.get(url, headers=outsider).status_code == 404
    assert client.put(url + "/sequence", headers=owner, json={"order_ids": [first["id"]]}).status_code == 422
    order_ids = [first["id"], second["id"]]
    changed = client.put(url + "/sequence", headers=owner, json={"order_ids": order_ids}).json()
    assert [stop["order_id"] for stop in changed["stops"]] == order_ids
    assert client.put(url + "/driver", headers=owner, json={"driver_reference":"driver-two"}).json()["driver_reference"] == "driver-two"
    optimized = client.post(url + "/optimize", headers=owner).json()
    assert [stop["order_id"] for stop in optimized["stops"]] == list(reversed(order_ids))

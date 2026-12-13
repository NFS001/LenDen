from datetime import datetime, timedelta, timezone
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.core import Business
from test_feature1_verification import create_admin, login_headers, register_account, upload_doc, verify_phone
from test_workflows import fulfil, login, place, product


def test_feature2_and_3_barcodes_and_catalogue_filters(demo):
    client = demo[0]
    buyer = login(demo, "retailer-a")
    other = login(demo, "retailer-b")

    item = client.post("/inventory/items", headers=buyer, json={"name": "Mustard Oil"}).json()["item_id"]
    client.post(f"/inventory/items/{item}/external-purchases", headers=buyer, json={"quantity": 18})
    assert client.put(f"/inventory/items/{item}/barcodes", headers=buyer, json={"barcode": "OIL-1L", "units": 1}).status_code == 200

    listed = client.get(f"/inventory/items/{item}/barcodes", headers=buyer)
    assert listed.status_code == 200
    assert listed.json() == [{"barcode": "OIL-1L", "units": 1}]

    lookup = client.get("/inventory/barcode", headers=buyer, params={"barcode": "OIL-1L"})
    assert lookup.status_code == 200
    assert lookup.json() == {"item_id": item, "units": 1, "name": "Mustard Oil", "quantity": 18, "unit": "piece"}

    assert client.delete(f"/inventory/items/{item}/barcodes/OIL-1L", headers=other).status_code == 404
    assert client.delete(f"/inventory/items/{item}/barcodes/OIL-1L", headers=buyer).status_code == 204
    assert client.get("/inventory/barcode", headers=buyer, params={"barcode": "OIL-1L"}).status_code == 404

    filters = client.get("/catalogue/filters", headers=buyer)
    assert filters.status_code == 200
    body = filters.json()
    assert "Beverages" in body["categories"]
    assert "Dhaka" in body["service_areas"]
    assert len(body["brands"]) >= 2
    assert len(body["suppliers"]) >= 2

    area_res = client.get("/catalogue/products", headers=buyer, params={"service_area": "dhaka"})
    assert area_res.status_code == 200 and area_res.json()["total"] > 0
    assert client.get("/catalogue/products", headers=buyer, params={"service_area": "Sylhet"}).json()["total"] == 0


def test_feature4_5_order_policy_stock_patch_and_promo_crud(demo):
    client, engine, password = demo
    create_admin(engine, password)
    admin_h = login_headers(client, "admin@demo.lenden.invalid", password)
    sup_a = login(demo, "supplier-a")
    sup_b = login(demo, "supplier-b")
    buyer = login(demo, "retailer-a")

    # OrderView exposes supplier pending policy flags
    order_a = place(demo, buyer, "DEMO-LIME", 2)
    order_b = place(demo, buyer, "DEMO-RICE", 3)
    assert order_a["allows_pending_edits"] is True
    assert order_b["allows_pending_edits"] is False

    # Supplier B toggles policy on -> reflected on pending order
    assert client.get("/supplier/order-policy", headers=sup_b).json() == {
        "allows_pending_edits": False,
        "allows_pending_cancellations": False,
    }
    assert client.put(
        "/supplier/order-policy",
        headers=sup_b,
        json={"allows_pending_edits": True, "allows_pending_cancellations": False},
    ).status_code == 200
    assert client.get(f"/retailer/orders/{order_b['id']}", headers=buyer).json()["allows_pending_edits"] is True

    # Non-pricing supplier rep cannot change order policy or edit promotions, but can patch stock
    with Session(engine) as db, db.begin():
        org = db.scalar(select(Business).where(Business.email == "supplier-a@demo.lenden.invalid"))
        org.trade_license_no = "TL-SUP-POL"
        owner_id = org.id
    rep = register_account(
        client,
        account_type="supplier",
        email="rep.pol@example.com",
        phone="01760000001",
        tin="423456789012",
        trade_license_no="TL-SUP-POL",
        invite_code=client.post("/verification/staff/invite", headers=sup_a).json()["invite_code"],
    )
    rep_id = rep.json()["id"]
    rep_h = login_headers(client, "rep.pol@example.com", "StrongPassword123!")
    verify_phone(client, rep_h)
    upload_doc(client, rep_h, doc_type="authorization")
    client.post("/verification/submit", headers=rep_h)
    client.put(f"/verification/staff/{rep_id}?active=true&allow_pricing=false", headers=sup_a)
    client.post(f"/admin/verification/{rep_id}/decision", headers=admin_h, json={"decision": "approve"})

    assert client.put(
        "/supplier/order-policy",
        headers=rep_h,
        json={"allows_pending_edits": False, "allows_pending_cancellations": False},
    ).status_code == 403

    lime = product(demo, "DEMO-LIME")
    patched = client.patch(f"/supplier/products/{lime.id}/stock", headers=rep_h, json={"available_packs": 77})
    assert patched.status_code == 200
    assert patched.json()["available_packs"] == 77

    expires = (datetime.now(timezone.utc) + timedelta(days=10)).isoformat()
    created_promo = client.post(
        f"/supplier/products/{lime.id}/promotions",
        headers=sup_a,
        json={"code": "FLASH5", "label": "Flash 5%", "percent_off": "5.00", "minimum_packs": 2, "expires_at": expires},
    )
    assert created_promo.status_code == 201
    offer_id = created_promo.json()["id"]

    assert client.put(
        f"/supplier/products/{lime.id}/promotions/{offer_id}",
        headers=rep_h,
        json={"code": "FLASH5", "label": "Flash 8%", "percent_off": "8.00", "minimum_packs": 2, "expires_at": expires},
    ).status_code == 403
    updated_promo = client.put(
        f"/supplier/products/{lime.id}/promotions/{offer_id}",
        headers=sup_a,
        json={"code": "FLASH5", "label": "Flash 8%", "percent_off": "8.00", "minimum_packs": 2, "expires_at": expires},
    )
    assert updated_promo.status_code == 200
    assert updated_promo.json()["label"] == "Flash 8%"
    assert client.delete(f"/supplier/products/{lime.id}/promotions/{offer_id}", headers=sup_a).status_code == 204


def test_feature7_8_10_depot_driver_attribution_and_settlement_validation(demo):
    client, engine, _ = demo
    sup = login(demo, "supplier-a")
    buyer = login(demo, "retailer-a")

    with Session(engine) as db, db.begin():
        s = db.scalar(select(Business).where(Business.email == "supplier-a@demo.lenden.invalid"))
        s.depot_lat = None
        s.depot_lng = None

    order = fulfil(demo, sup, place(demo, buyer, "DEMO-LIME", 2), 2).json()
    assert client.get("/supplier/depot", headers=sup).status_code == 404
    assert client.get("/retailer/shop-entrance", headers=buyer).status_code == 200

    # Creating a plan without start_lat/start_lng fails until supplier depot is confirmed
    plan_payload = {
        "driver_reference": "Kamrul-01",
        "delivery_date": order["expected_delivery"],
        "area": "Dhaka",
        "capacity_packs": 2,
        "stops": [{"order_id": order["id"]}],
    }
    assert client.post("/supplier/delivery-plans", headers=sup, json=plan_payload).status_code == 409

    assert client.put("/supplier/depot", headers=sup, json={"latitude": 23.82, "longitude": 90.41}).status_code == 200
    assert client.get("/supplier/depot", headers=sup).json() == {"latitude": 23.82, "longitude": 90.41}

    plan = client.post("/supplier/delivery-plans", headers=sup, json=plan_payload)
    assert plan.status_code == 201, plan.text
    assert (plan.json()["start_lat"], plan.json()["start_lng"]) == (23.82, 90.41)

    access = client.post(f"/supplier/delivery-plans/{plan.json()['id']}/driver-access", headers=sup).json()
    drv = {"Authorization": "Bearer " + access["access_token"]}
    line = order["items"][0]
    client.put(f"/driver/orders/{order['id']}/delivery/status", headers=drv, json={"stage": "on_route"})
    client.put(f"/driver/orders/{order['id']}/delivery/status", headers=drv, json={"stage": "arrived"})
    client.put(
        f"/driver/orders/{order['id']}/delivery/proof",
        headers=drv,
        json={"recipient": "Shop Owner", "quantities": [{"line_id": line["id"], "product_id": line["product_id"], "units": 24}]},
    )

    history = client.get(f"/retailer/orders/{order['id']}", headers=buyer).json()["history"]
    assert any(h["event"] == "on_route" and h["actor_name"] == "Driver: Kamrul-01" for h in history)

    pending = client.get("/inventory/deliveries", headers=buyer).json()
    assert len(pending) == 1 and pending[0]["limit"] == 24
    assert pending[0]["receipt_id"] is None and pending[0]["product_id"] == line["product_id"]
    assert client.get("/inventory/deliveries", headers=login(demo, "retailer-b")).json() == []
    receipt = client.post(
        f"/retailer/order-lines/{line['id']}/receipt",
        headers=buyer,
        json={"product_id": line["product_id"], "units": 24},
    ).json()
    recorded, = client.get("/inventory/deliveries", headers=buyer).json()
    assert recorded["received"] == 24 and recorded["receipt_id"] == receipt["receipt_id"]
    ret = client.post(
        "/retailer/returns",
        headers=buyer,
        json={"request_id": str(uuid4()), "receipt_id": receipt["receipt_id"], "quantity": 1, "reason": "Dented cap", "remedy": "refund"},
    ).json()
    client.post(f"/supplier/returns/{ret['id']}/decision", headers=sup, json={"decision": "approve", "reason": "Confirmed"})
    client.post(f"/retailer/returns/{ret['id']}/handover", headers=buyer)
    assert client.post(f"/retailer/returns/{ret['id']}/settlement", headers=buyer, json={"reference": "x"}).status_code == 422
    assert client.post(f"/retailer/returns/{ret['id']}/settlement", headers=buyer, json={"reference": "BKASH-REF-901"}).status_code == 200


def test_retail_stock_units(demo):
    client = demo[0]
    buyer = login(demo, "retailer-a")
    items = client.get("/inventory/items", headers=buyer).json()
    rice = next(i for i in items if i["name"] == "Loose rice")
    snack = next(i for i in items if i["sku"] == "DEMO-POTATA")
    assert rice["unit"] == "kg" and snack["unit"] == "piece"
    path = "/inventory/items/" + str(rice["item_id"])
    for value in [0, -1, True, "1", 0.0001]:
        assert client.post(path+"/sales", headers=buyer, json={"quantity":value}).status_code == 422
    for action, qty, expected in [("sales", .25, 24.75), ("damage", .001, 24.749),
                                  ("external-purchases", .251, 25)]:
        res = client.post(path+"/"+action, headers=buyer, json={"quantity":qty})
        assert res.json()["quantity_remaining"] == expected
    assert client.post(path+"/sales", headers=buyer, json={"quantity":25.001}).status_code == 409
    for item, status in [(rice, 200), (snack, 422)]:
        url = "/inventory/items/" + str(item["item_id"])
        assert client.put(url+"/barcodes", headers=buyer,
                          json={"barcode":"HALF", "units":.5}).status_code == status
    assert client.get("/inventory/barcode?barcode=HALF", headers=buyer).json()["units"] == .5
    for action in ["damage","sales","external-purchases"]:
        assert client.post("/inventory/items/"+str(snack["item_id"])+"/"+action, headers=buyer,
                           json={"quantity":.5}).status_code == 422
    for unit, status in [("litre",201),("invalid",422)]:
        assert client.post("/inventory/items", headers=buyer,
                           json={"name":"Loose oil","unit":unit}).status_code == status


def test_unilever_filter_uses_real_brand_and_distinct_pack_images(demo):
    client = demo[0]
    headers = login(demo, "retailer-a")
    brands = client.get("/catalogue/filters", headers=headers).json()["brands"]
    assert "Rin" not in [b["name"] for b in brands]
    brand = next(b for b in brands if b["name"] == "Unilever")
    items = client.get("/catalogue/products", headers=headers, params={"brand_id":brand["id"]}).json()["items"]
    assert {p["sku"] for p in items} == {"DEMO-RIN-1KG", "DEMO-RIN-500G"}
    assert len({p["image_path"] for p in items}) == 2

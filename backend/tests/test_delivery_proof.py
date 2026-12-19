from test_workflows import driver_login
from test_workflows import fulfil, login, place


def test_delivery_proof_from_route_assignment_to_inventory(demo):
    client = demo[0]
    buyer = login(demo, "retailer-a")
    outsider = login(demo, "retailer-b")
    supplier = login(demo, "supplier-a")
    other_supplier = login(demo, "supplier-b")
    order = place(demo, buyer, "DEMO-LIME", 2)
    allocated = fulfil(demo, supplier, order, 2)
    assert allocated.status_code == 200, allocated.text
    order = allocated.json()
    another_order = place(demo, buyer, "DEMO-LIME", 2)
    plan = client.post("/supplier/delivery-plans", headers=supplier, json={
        "driver_id": 1, "delivery_date": order["expected_delivery"], "area": "Dhaka",
        "capacity_packs": 2,
        "stops": [{"order_id": order["id"], "latitude": 23.1, "longitude": 90.1}],
    })
    assert plan.status_code == 201, plan.text
    plan_path = f"/supplier/delivery-plans/{plan.json()['id']}"
    assert client.post(plan_path + "/driver-access", headers=other_supplier).status_code == 404

    revoked = driver_login(demo)
    assert client.put(plan_path + "/driver", headers=supplier, json={"driver_id": 2}).status_code == 200
    url = f"/driver/routes/{plan.json()['id']}"
    assert client.get(url, headers=revoked).status_code == 404
    driver = driver_login(demo, 2)
    assert client.get(url, headers=driver).json()["stops"][0]["order_id"] == order["id"]
    assert client.put(f"/driver/orders/{another_order['id']}/delivery/status", headers=driver,
                      json={"stage": "on_route"}).status_code == 404
    base = f"/driver/orders/{order['id']}/delivery"
    track = f"/retailer/orders/{order['id']}/delivery"
    line = order["items"][0]
    qty = {"line_id": line["id"], "product_id": line["product_id"], "units": 20}
    proof = {"recipient": "Store manager", "quantities": [qty]}
    assert client.get(track, headers=outsider).status_code == 404
    assert client.put(base + "/status", headers=buyer, json={"stage": "on_route"}).status_code == 401
    assert client.put(base + "/proof", headers=driver, json=proof).status_code == 409
    assert client.put(base + "/status", headers=driver, json={"stage": "arrived"}).status_code == 409
    contact = f"/orders/{order['id']}/summary"
    assigned = client.get(contact, headers=buyer).json()
    assert assigned["driver_phone"] and assigned["can_message_driver"]
    for stage in ["on_route", "arrived"]:
        assert client.put(base + "/status", headers=driver, json={"stage": stage}).status_code == 200
        assert client.get(track, headers=buyer).json()["stage"] == stage
        for party in (buyer, supplier):
            assert client.get(contact, headers=party).json()["driver_phone"].startswith("+880")
        for party in (outsider, other_supplier):
            assert client.get(contact, headers=party).status_code == 404
    from uuid import uuid4
    path="/delivery/messages"
    assert client.put(base+"/location",headers=driver,json={"lat":23.5,"lng":90.2,"accuracy":8}).is_success
    for user in [supplier,buyer]:
        r=client.get(path,headers=user).json()["items"][0]
        assert r["position"]["order"]==order["id"] and r["position"]["accuracy"]==8
    assert not client.get(path,headers=outsider).json()["items"]
    payload=dict(order=order["id"])
    for party in (buyer,supplier):
        assert client.get(path,headers=party).json()["items"][0]["unread"]==2
        history=client.post(path,headers=party,json=payload).json()["messages"]
        assert [m["event"] for m in history]==["on_route","arrived"]
    assert client.post(path,headers=outsider,json=payload).status_code==404
    assert client.post("/driver"+path,headers=revoked,json=payload).status_code==404
    msg=dict(payload,body="At the gate",request_id=str(uuid4()))
    for _ in range(2):
        assert len(client.post("/driver"+path,headers=driver,json=msg).json()["messages"])==3
    assert client.post(path,headers=buyer,json=dict(payload,read=history[-1]["id"])).is_success
    assert client.get(path,headers=buyer).json()["items"][0]["unread"]==1
    assert client.put(base + "/proof", headers=driver, json=dict(proof, quantities=[dict(qty, units=25)])).status_code == 422
    assert client.put(base + "/proof", headers=driver, json=proof).status_code == 409
    proof["otp"] = client.post(track + "/otp", headers=buyer).json()["code"]
    assert client.post(track + "/otp", headers=buyer).status_code == 429
    assert client.put(base + "/proof", headers=driver, json=dict(proof, otp="wrong")).status_code == 422
    accepted = client.put(base + "/proof", headers=driver, json=proof)
    assert accepted.status_code == 200, accepted.text
    for party in (buyer, supplier):
        completed = client.get(contact, headers=party).json()
        assert completed["driver_phone"] == assigned["driver_phone"]
        assert completed["can_message_driver"] is True
    assert "position" not in client.get(path,headers=buyer).json()["items"][0]
    assert accepted.json()["stage"] == "delivered_in_inspection"
    assert client.get(plan_path, headers=supplier).json()["stops"][0]["delivered"] is True
    assert client.get("/driver/routes", headers=driver).json()[0]["completed"] == 1
    assert accepted.json() == client.put(base + "/proof", headers=driver, json=proof).json()
    assert client.put(base + "/proof", headers=driver, json=dict(proof, recipient="Someone else")).status_code == 409
    assert accepted.json() == client.get(track, headers=buyer).json()

    receipt_path = f"/retailer/order-lines/{line['id']}/receipt"
    assert client.post(receipt_path, headers=buyer,
                       json={"product_id": line["product_id"], "units": 24}).status_code == 422
    assert client.post(receipt_path, headers=buyer,
                       json={"product_id": line["product_id"], "units": 20}).status_code == 201
    complaint = client.post(f"/orders/{order['id']}/complaints", headers=buyer,
                            json={"description": "Four units missing", "order_line_id": str(line["id"])})
    assert complaint.status_code == 201, complaint.text
    assert client.get(track, headers=buyer).json()["issue_id"] == complaint.json()["complaint_id"]
    assert client.post(f"/orders/{order['id']}/complaints", headers=buyer,
                       json={"description":"Repeat report"}).status_code == 409


def test_driver_account_login_and_eligible_orders_flow(demo):
    client = demo[0]
    buyer = login(demo, "retailer-a")
    supplier = login(demo, "supplier-a")

    order = fulfil(demo, supplier, place(demo, buyer, "DEMO-LIME", 2), 2).json()
    eligible = client.get("/supplier/delivery-plans/eligible-orders", headers=supplier)
    assert eligible.status_code == 200
    assert any(item["order_id"] == order["id"] for item in eligible.json())

    plan = client.post("/supplier/delivery-plans", headers=supplier, json={
        "driver_id": 1, "delivery_date": order["expected_delivery"], "area": "Dhaka",
        "capacity_packs": 2,
        "stops": [{"order_id": order["id"], "latitude": 23.79, "longitude": 90.40}],
    }).json()

    # Once assigned, the order is removed from eligible-orders.
    eligible_after = client.get("/supplier/delivery-plans/eligible-orders", headers=supplier).json()
    assert all(item["order_id"] != order["id"] for item in eligible_after)

    driver_headers = driver_login(demo)
    url = f"/driver/routes/{plan['id']}"
    assert client.get("/driver/routes",headers=driver_headers).json()[0]["unread"]
    assert client.post(url+"/seen",headers=driver_headers).status_code == 200
    assert not client.get("/driver/routes",headers=driver_headers).json()[0]["unread"]
    deliveries = client.get(url, headers=driver_headers)
    assert deliveries.status_code == 200
    stop = deliveries.json()["stops"][0]
    assert stop["order_id"] == order["id"]
    assert stop["allocated_items"][0]["allocated_units"] == 24

    assert client.put(f"/driver/orders/{order['id']}/delivery/status", headers=driver_headers,
                      json={"stage": "on_route"}).status_code == 200
    assert client.put(f"/driver/orders/{order['id']}/delivery/status", headers=driver_headers,
                      json={"stage": "arrived"}).status_code == 200
    item_line = stop["allocated_items"][0]
    proof_res = client.put(f"/driver/orders/{order['id']}/delivery/proof", headers=driver_headers, json={
        "otp": client.post(f"/retailer/orders/{order['id']}/delivery/otp", headers=buyer).json()["code"], "recipient": "Shop Owner",
        "quantities": [{"line_id": item_line["line_id"], "product_id": item_line["product_id"], "units": 24}],
    })
    assert proof_res.status_code == 200
    assert proof_res.json()["stage"] == "delivered_in_inspection"

    assert client.put(f"/supplier/delivery-plans/{plan['id']}/driver", headers=supplier,
                      json={"driver_id": 2}).status_code == 409
    assert client.get(url, headers=driver_headers).status_code == 200
    assert client.get("/driver/routes",headers=driver_headers).json()[0]["completed"] == 1
    fleet = client.get("/supplier/delivery-plans/suggestions",headers=supplier).json()
    assert not next(d for d in fleet["drivers"] if d["id"] == 1)["booked"]

    more = fulfil(demo, supplier, place(demo, buyer, "DEMO-LIME", 2), 2).json()
    assert client.post("/supplier/delivery-plans",headers=supplier,json={
        "driver_id":1,"delivery_date":order["expected_delivery"],"area":"Dhaka","capacity_packs":2,
        "stops":[{"order_id":more["id"],"latitude":23.79,"longitude":90.40}]}).status_code==201
    assert client.get(url,headers=driver_headers).status_code==200

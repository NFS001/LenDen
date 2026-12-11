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
        "driver_reference": "Driver 1", "delivery_date": order["expected_delivery"], "area": "Dhaka",
        "capacity_packs": 2, "start_lat": 23, "start_lng": 90,
        "stops": [{"order_id": order["id"], "latitude": 23.1, "longitude": 90.1}],
    })
    assert plan.status_code == 201, plan.text
    plan_path = f"/supplier/delivery-plans/{plan.json()['id']}"
    assert client.post(plan_path + "/driver-access", headers=other_supplier).status_code == 404

    def driver_token():
        issued = client.post(plan_path + "/driver-access", headers=supplier)
        assert issued.status_code == 200, issued.text
        return {"Authorization": "Bearer " + issued.json()["access_token"]}

    revoked = driver_token()
    assert client.put(plan_path + "/driver", headers=supplier,
                      json={"driver_reference": "Driver 2"}).status_code == 200
    assert client.get("/driver/delivery-plan", headers=revoked).status_code == 401
    driver = driver_token()
    assert client.get("/driver/delivery-plan", headers=driver).json()["stops"][0]["order_id"] == order["id"]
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
    for stage in ["on_route", "arrived"]:
        assert client.put(base + "/status", headers=driver, json={"stage": stage}).status_code == 200
        assert client.get(track, headers=buyer).json()["stage"] == stage
    assert client.put(base + "/proof", headers=driver, json=dict(proof, quantities=[dict(qty, units=25)])).status_code == 422
    accepted = client.put(base + "/proof", headers=driver, json=proof)
    assert accepted.status_code == 200, accepted.text
    assert accepted.json()["stage"] == "delivered_in_inspection"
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


def test_driver_otp_login_and_eligible_orders_flow(demo):
    client = demo[0]
    buyer = login(demo, "retailer-a")
    supplier = login(demo, "supplier-a")

    order = fulfil(demo, supplier, place(demo, buyer, "DEMO-LIME", 2), 2).json()
    eligible = client.get("/supplier/delivery-plans/eligible-orders", headers=supplier)
    assert eligible.status_code == 200
    assert any(item["order_id"] == order["id"] for item in eligible.json())

    plan = client.post("/supplier/delivery-plans", headers=supplier, json={
        "driver_reference": "Driver OTP 1", "delivery_date": order["expected_delivery"], "area": "Dhaka",
        "capacity_packs": 2, "start_lat": 23.81, "start_lng": 90.41,
        "stops": [{"order_id": order["id"], "latitude": 23.79, "longitude": 90.40}],
    }).json()

    # Once assigned, the order is removed from eligible-orders.
    eligible_after = client.get("/supplier/delivery-plans/eligible-orders", headers=supplier).json()
    assert all(item["order_id"] != order["id"] for item in eligible_after)

    issued = client.post(f"/supplier/delivery-plans/{plan['id']}/driver-otp", headers=supplier)
    assert issued.status_code == 200
    otp = issued.json()["otp"]
    assert len(otp) == 6 and otp.isdigit()

    wrong = "000000" if otp != "000000" else "999999"
    assert client.post("/driver/login", json={"plan_id": plan["id"], "otp": wrong}).status_code == 401
    token_res = client.post("/driver/login", json={"plan_id": plan["id"], "otp": otp})
    assert token_res.status_code == 200
    assert client.post("/driver/login", json={"plan_id": plan["id"], "otp": otp}).status_code == 401
    driver_headers = {"Authorization": "Bearer " + token_res.json()["access_token"]}

    deliveries = client.get("/driver/deliveries", headers=driver_headers)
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
        "recipient": "Shop Owner",
        "quantities": [{"line_id": item_line["line_id"], "product_id": item_line["product_id"], "units": 24}],
    })
    assert proof_res.status_code == 200
    assert proof_res.json()["stage"] == "delivered_in_inspection"

    # Reassigning the driver revokes the active OTP session.
    assert client.put(f"/supplier/delivery-plans/{plan['id']}/driver", headers=supplier,
                      json={"driver_reference": "Driver OTP 2"}).status_code == 200
    assert client.get("/driver/deliveries", headers=driver_headers).status_code == 401

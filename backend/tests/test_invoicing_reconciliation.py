from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.core import Business, Order, Product
from app.models.invoicing import Invoice, InvoiceAdjustment, PaymentRecord
from app.services.fulfilment import record_delivery_stage
from test_workflows import driver_login, fulfil, login, place


def _inspect_for_invoice(demo, order, retailer, quantities):
    # Feature 12 adds two independent confirmations to the Feature 14 fixture.
    from scripts.seed_credit import actors, api
    client, engine, password = demo
    who = actors(client,engine,password)
    oid = order["id"]
    inspection = api(client,"PUT",f"/admin/orders/{oid}/inspection-agent",who["admin"],{"agent_id":who["agent"]})
    witness, receipt = [], []
    for line in inspection["lines"]:
        units = quantities[line["product_id"]]
        shortage = units < line["expected_units"]
        witness.append(dict(allocation_id=line["allocation_id"],delivered=units,correct=units,
                            observation="shortage" if shortage else "correct"))
        receipt.append(dict(allocation_id=line["allocation_id"],accepted=units,reason="missing" if shortage else "accepted"))
    api(client,"PUT",f"/agent/orders/{oid}/inspection",who["a"],dict(present=True,evidence="Signed delivery note",lines=witness))
    api(client,"PUT",f"/retailer/orders/{oid}/inspection",retailer,dict(evidence="Retailer count",lines=receipt))


def _prepare_delivered_order_with_receipt(demo):
    client, engine, _ = demo
    retailer = login(demo, "retailer-a")
    supplier = login(demo, "supplier-a")

    lime_id = client.get("/catalogue/products", headers=retailer, params={"search": "DEMO-LIME"}).json()["items"][0]["id"]
    orange_id = client.get("/catalogue/products", headers=retailer, params={"search": "DEMO-ORANGE"}).json()["items"][0]["id"]

    # Order 4 packs of DEMO-LIME (qualifies for DEMO-LIME-10: 10% off -> unit_price 108.00, list_price 120.00).
    order = client.post(
        "/retailer/orders",
        headers=retailer,
        json={"request_id": str(uuid4()), "items": [{"product_id": lime_id, "quantity": 4}]},
    ).json()[0]
    line = order["items"][0]

    # Fulfil 2 packs of DEMO-LIME + propose 1 pack replacement DEMO-ORANGE (94.50).
    fulfil_res = fulfil(
        demo,
        supplier,
        order,
        2,
        replacement={"product_id": orange_id, "quantity": 1},
    )
    assert fulfil_res.status_code == 200, fulfil_res.text
    replacement_id = fulfil_res.json()["items"][0]["replacement"]["id"]
    approve_res = client.post(
        f"/retailer/orders/{order['id']}/replacements/{replacement_id}/decision",
        headers=retailer,
        json={"decision": "approve"},
    )
    assert approve_res.status_code == 200, approve_res.text

    # Before delivery_in_inspection, invoice generation is blocked.
    assert client.post(f"/supplier/orders/{order['id']}/invoice", headers=supplier, json={}).status_code == 409

    # Dispatch via route plan & driver proof (18 units of LIME, 6 units of ORANGE).
    plan = client.post(
        "/supplier/delivery-plans",
        headers=supplier,
        json={
            "driver_id": 1,
            "delivery_date": approve_res.json()["expected_delivery"],
            "area": "Dhaka",
            "capacity_packs": 5,
            "stops": [{"order_id": order["id"], "latitude": 23.79, "longitude": 90.40}],
        },
    )
    assert plan.status_code == 201, plan.text
    driver = driver_login(demo)
    assert client.put(f"/driver/orders/{order['id']}/delivery/status", headers=driver, json={"stage": "on_route"}).status_code == 200
    assert client.put(f"/driver/orders/{order['id']}/delivery/status", headers=driver, json={"stage": "arrived"}).status_code == 200
    proof = client.put(
        f"/driver/orders/{order['id']}/delivery/proof",
        headers=driver,
        json={
            "otp": client.post(f"/retailer/orders/{order['id']}/delivery/otp", headers=retailer).json()["code"], "recipient": "Shop Manager",
            "quantities": [
                {"line_id": line["id"], "product_id": lime_id, "units": 18},
                {"line_id": line["id"], "product_id": orange_id, "units": 6},
            ],
        },
    )
    assert proof.status_code == 200, proof.text

    # Confirm only the first line receipt -> invoicing blocked until second delivered line is confirmed.
    r1 = client.post(
        f"/retailer/order-lines/{line['id']}/receipt",
        headers=retailer,
        json={"product_id": lime_id, "units": 18},
    )
    assert r1.status_code == 201, r1.text
    assert client.post(f"/supplier/orders/{order['id']}/invoice", headers=supplier, json={}).status_code == 409

    r2 = client.post(
        f"/retailer/order-lines/{line['id']}/receipt",
        headers=retailer,
        json={"product_id": orange_id, "units": 6},
    )
    assert r2.status_code == 201, r2.text
    _inspect_for_invoice(demo, order, retailer, {lime_id:18, orange_id:6})
    return retailer, supplier, order, r1.json(), r2.json(), lime_id, orange_id


def test_immutable_invoice_snapshot_receipt_valuation_and_pdf(demo):
    client, engine, _ = demo
    retailer, supplier, order, r1, r2, lime_id, orange_id = _prepare_delivered_order_with_receipt(demo)
    other_retailer = login(demo, "retailer-b")
    other_supplier = login(demo, "supplier-b")

    # Concurrent generation creates exactly one immutable invoice.
    def gen(_):
        return client.post(f"/supplier/orders/{order['id']}/invoice", headers=supplier, json={})

    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(gen, range(2)))
    assert all(res.status_code == 201 for res in responses)
    assert responses[0].json()["invoice_id"] == responses[1].json()["invoice_id"]

    inv = client.post(f"/retailer/orders/{order['id']}/invoice", headers=retailer, json={}).json()
    invoice_id = inv["invoice_id"]
    assert inv["supplier_order_id"] == order["id"]
    # LIME: 18/12 * 120 = 180.00 gross, 18/12 * 108 = 162.00 net, 18.00 discount.
    # ORANGE: 6/6 * 94.50 = 94.50 gross/net.
    assert inv["gross_amount"] == "274.50"
    assert inv["discount_amount"] == "18.00"
    assert inv["subtotal_amount"] == "256.50"
    assert inv["net_total"] == "256.50"
    assert inv["balance_due"] == "256.50"
    assert inv["status"] == "unpaid"
    assert len(inv["items"]) == 2

    # Mutate catalog prices & business names -> invoice snapshot stays immutable.
    with Session(engine) as db, db.begin():
        db.get(Product, lime_id).price_per_pack = Decimal("999.00")
        db.get(Business, order["supplier_id"]).name = "Renamed Supplier Co"
        db.get(Business, order["retailer_id"]).name = "Renamed Shop"

    fetched = client.get(f"/invoices/{invoice_id}", headers=retailer)
    assert fetched.status_code == 200
    assert fetched.json()["subtotal_amount"] == "256.50"
    assert fetched.json()["supplier_name"] == "LenDen Demo Beverage Supply"
    assert fetched.json()["retailer_name"] == "LenDen Demo Corner Shop"

    # Cross-account isolation.
    assert client.get(f"/invoices/{invoice_id}", headers=other_retailer).status_code == 404
    assert client.get(f"/invoices/{invoice_id}", headers=other_supplier).status_code == 404
    assert client.get(f"/invoices/{invoice_id}/pdf", headers=other_retailer).status_code == 404

    # PDF generation produces valid PDF bytes.
    pdf = client.get(f"/invoices/{invoice_id}/pdf", headers=supplier)
    assert pdf.status_code == 200
    assert pdf.headers["content-type"] == "application/pdf"
    assert pdf.headers["x-content-type-options"] == "nosniff"
    assert pdf.content.startswith(b"%PDF-")


def test_feature10_one_time_adjustments_and_test_payment_isolation(demo):
    client, engine, _ = demo
    retailer, supplier, order, r1, r2, _, _ = _prepare_delivered_order_with_receipt(demo)
    other_supplier = login(demo, "supplier-b")

    # Seed a verified advance payment tied to supplier_order_id BEFORE invoice generation,
    # plus a TEST confirmation and an unmatched verified balance payment.
    with Session(engine) as db, db.begin():
        now = datetime.now(timezone.utc)
        advance = PaymentRecord(
            invoice_id=None,
            supplier_order_id=order["id"],
            retailer_id=order["retailer_id"],
            supplier_id=order["supplier_id"],
            payment_reference="BKASH-ADV-001",
            provider="bkash",
            payment_phase="advance",
            amount=Decimal("100.00"),
            currency="BDT",
            is_test=False,
            confirmation_status="verified",
            confirmed_at=now,
        )
        test_pay = PaymentRecord(
            invoice_id=None,
            supplier_order_id=order["id"],
            retailer_id=order["retailer_id"],
            supplier_id=order["supplier_id"],
            payment_reference="TEST-SANDBOX-999",
            provider="test_sandbox",
            payment_phase="balance",
            amount=Decimal("500.00"),
            currency="BDT",
            is_test=True,
            confirmation_status="test_confirmed",
            confirmed_at=now,
        )
        balance_pay = PaymentRecord(
            invoice_id=None,
            supplier_order_id=None,
            retailer_id=order["retailer_id"],
            supplier_id=order["supplier_id"],
            payment_reference="SSL-BAL-002",
            provider="sslcommerz",
            payment_phase="balance",
            amount=Decimal("102.50"),
            currency="BDT",
            is_test=False,
            confirmation_status="verified",
            confirmed_at=now,
        )
        db.add_all([advance, test_pay, balance_pay])
        db.flush()
        adv_id, test_id, bal_id = advance.id, test_pay.id, balance_pay.id

    # Generating invoice auto-links verified advance payment (100.00) and ignores TEST payment (500.00).
    inv = client.post(f"/supplier/orders/{order['id']}/invoice", headers=supplier, json={}).json()
    invoice_id = inv["invoice_id"]
    assert inv["paid_amount"] == "100.00"
    assert inv["balance_due"] == "156.50"
    assert inv["status"] == "partially_paid"
    assert [p["payment_reference"] for p in inv["payments"]] == ["BKASH-ADV-001"]

    # Unmatched payments list excludes TEST payments and already-linked advance payment.
    unmatched = client.get("/supplier/payments/unmatched", headers=supplier).json()
    assert [p["id"] for p in unmatched] == [bal_id]

    # Attempting to reconcile TEST payment fails with 409.
    assert client.post(
        f"/supplier/invoices/{invoice_id}/reconcile",
        headers=supplier,
        json={"payment_record_ids": [test_id]},
    ).status_code == 409

    # Complete a Feature 10 replacement return -> rejected for invoice adjustment (422).
    rep_case = client.post(
        "/retailer/returns",
        headers=retailer,
        json={
            "request_id": str(uuid4()),
            "receipt_id": r2["receipt_id"],
            "quantity": 2,
            "reason": "Dented can",
            "remedy": "replacement",
        },
    ).json()
    client.post(f"/supplier/returns/{rep_case['id']}/decision", headers=supplier, json={"decision": "approve", "reason": "Ok"})
    client.post(f"/retailer/returns/{rep_case['id']}/handover", headers=retailer)
    client.post(f"/retailer/returns/{rep_case['id']}/settlement", headers=retailer, json={"reference": "REPL-REF-1"})
    assert client.post(
        f"/supplier/invoices/{invoice_id}/adjustments",
        headers=supplier,
        json={"return_case_id": rep_case["id"]},
    ).status_code == 422

    # Complete a Feature 10 credit_note return for 6 units of DEMO-LIME (worth 54.00).
    cn_case = client.post(
        "/retailer/returns",
        headers=retailer,
        json={
            "request_id": str(uuid4()),
            "receipt_id": r1["receipt_id"],
            "quantity": 6,
            "reason": "Leaking carton",
            "remedy": "credit_note",
        },
    ).json()
    client.post(f"/supplier/returns/{cn_case['id']}/decision", headers=supplier, json={"decision": "approve", "reason": "Approved CN"})
    # Must be completed before adjusting invoice.
    assert client.post(
        f"/supplier/invoices/{invoice_id}/adjustments",
        headers=supplier,
        json={"return_case_id": cn_case["id"]},
    ).status_code == 409
    client.post(f"/retailer/returns/{cn_case['id']}/handover", headers=retailer)
    client.post(f"/retailer/returns/{cn_case['id']}/settlement", headers=retailer, json={"reference": "CN-SETTLE-77"})

    def listed_return():
        rows = client.get("/supplier/returns", headers=supplier).json()
        return next(row for row in rows if row["id"] == cn_case["id"])
    assert listed_return()["adjustable_invoice"] == invoice_id
    # Apply one-time Feature 10 adjustment.
    adj_res = client.post(
        f"/supplier/invoices/{invoice_id}/adjustments",
        headers=supplier,
        json={"return_case_id": cn_case["id"]},
    )
    assert adj_res.status_code == 201, adj_res.text
    assert listed_return()["adjusted"] and not listed_return()["adjustable_invoice"]
    adj_body = adj_res.json()
    assert adj_body["adjustment_total"] == "54.00"
    assert adj_body["net_total"] == "202.50"
    assert adj_body["balance_due"] == "102.50"
    assert adj_body["adjustments"][0]["return_settlement_reference"] == "CN-SETTLE-77"
    assert client.post(
        f"/supplier/invoices/{invoice_id}/adjustments",
        headers=supplier,
        json={"return_case_id": cn_case["id"]},
    ).status_code == 409
    assert client.post(
        f"/supplier/invoices/{invoice_id}/adjustments",
        headers=other_supplier,
        json={"return_case_id": cn_case["id"]},
    ).status_code == 404

    # Verify Feature 10 settlement reference never polluted payment_records.payment_reference.
    with Session(engine) as db:
        refs = db.scalars(select(PaymentRecord.payment_reference)).all()
        assert "CN-SETTLE-77" not in refs
        # Even if a TEST record were linked directly to invoice_id, paid_amount ignores it.
        db.get(PaymentRecord, test_id).invoice_id = invoice_id
        db.commit()

    # Reconcile the remaining verified balance payment (102.50) -> invoice becomes paid (100 + 102.50 = 202.50).
    rec_res = client.post(
        f"/supplier/invoices/{invoice_id}/reconcile",
        headers=supplier,
        json={"payment_record_ids": [bal_id]},
    )
    assert rec_res.status_code == 200, rec_res.text
    rec_body = rec_res.json()
    assert rec_body["paid_amount"] == "202.50"
    assert rec_body["balance_due"] == "0.00"
    assert rec_body["status"] == "paid"
    assert {p["payment_reference"] for p in rec_body["payments"] if not p["is_test"]} == {
        "BKASH-ADV-001",
        "SSL-BAL-002",
    }

    # Official receipt is blocked for TEST payment, allowed for verified instalments, and exports valid PDF.
    assert client.post(f"/invoices/{invoice_id}/payments/{test_id}/receipt", headers=retailer).status_code == 409
    assert client.get(f"/invoices/{invoice_id}/payments/{bal_id}/receipt/pdf", headers=retailer).status_code == 409

    rcp1 = client.post(f"/invoices/{invoice_id}/payments/{adv_id}/receipt", headers=retailer)
    assert rcp1.status_code == 201, rcp1.text
    assert rcp1.json()["instalment_index"] == 1
    assert rcp1.json()["total_verified_instalments"] == 2
    rcp2 = client.post(f"/invoices/{invoice_id}/payments/{bal_id}/receipt", headers=supplier)
    assert rcp2.status_code == 201, rcp2.text
    assert rcp2.json()["instalment_index"] == 2
    assert rcp2.json()["remaining_balance"] == "0.00"

    rcp_pdf = client.get(f"/invoices/{invoice_id}/payments/{bal_id}/receipt/pdf", headers=retailer)
    assert rcp_pdf.status_code == 200
    assert rcp_pdf.headers["content-type"] == "application/pdf"
    assert rcp_pdf.content.startswith(b"%PDF-")

    # Filtering & pagination on supplier/retailer invoices.
    paid_page = client.get("/retailer/invoices", headers=retailer, params={"status": "paid"}).json()
    assert paid_page["total"] == 1 and paid_page["items"][0]["invoice_id"] == invoice_id
    assert client.get("/supplier/invoices", headers=supplier, params={"status": "unpaid"}).json()["total"] == 0


def test_zero_unit_shortage_rounding_cap_and_overpaid_status(demo):
    client, engine, _ = demo
    retailer = login(demo, "retailer-a")
    supplier = login(demo, "supplier-a")

    with Session(engine) as db:
        lime = db.scalar(select(Product).where(Product.sku == "DEMO-LIME"))
        tea = db.scalar(select(Product).where(Product.sku == "DEMO-TEA"))
        # DEMO-TEA has 1 pack available (24 units); set price to 100.00 and units_per_pack to 3 to exercise rounding cap.
    with Session(engine) as db, db.begin():
        tea_row = db.get(Product, tea.id)
        tea_row.units_per_pack = 3
        tea_row.price_per_pack = Decimal("100.00")

    order = client.post(
        "/retailer/orders",
        headers=retailer,
        json={
            "request_id": str(uuid4()),
            "items": [
                {"product_id": lime.id, "quantity": 2},
                {"product_id": tea.id, "quantity": 1},
            ],
        },
    ).json()[0]
    lime_line, tea_line = order["items"]
    expected_delivery = (datetime.now(timezone.utc) + timedelta(days=2)).date().isoformat()
    fulfil_res = client.post(
        f"/supplier/orders/{order['id']}/fulfilment",
        headers=supplier,
        json={
            "expected_delivery": expected_delivery,
            "items": [
                {"item_id": lime_line["id"], "confirmed_packs": 2},
                {"item_id": tea_line["id"], "confirmed_packs": 1},
            ],
        },
    )
    assert fulfil_res.status_code == 200, fulfil_res.text

    plan = client.post(
        "/supplier/delivery-plans",
        headers=supplier,
        json={
            "driver_id": 1,
            "delivery_date": expected_delivery,
            "area": "Dhaka",
            "capacity_packs": 5,
            "stops": [{"order_id": order["id"], "latitude": 23.79, "longitude": 90.40}],
        },
    ).json()
    driver = driver_login(demo)
    client.put(f"/driver/orders/{order['id']}/delivery/status", headers=driver, json={"stage": "on_route"})
    client.put(f"/driver/orders/{order['id']}/delivery/status", headers=driver, json={"stage": "arrived"})
    # 0 units delivered for DEMO-LIME (complete shortage), 3 units delivered for DEMO-TEA.
    assert client.put(
        f"/driver/orders/{order['id']}/delivery/proof",
        headers=driver,
        json={
            "otp": client.post(f"/retailer/orders/{order['id']}/delivery/otp", headers=retailer).json()["code"], "recipient": "Shopkeeper",
            "quantities": [
                {"line_id": lime_line["id"], "product_id": lime.id, "units": 0},
                {"line_id": tea_line["id"], "product_id": tea.id, "units": 3},
            ],
        },
    ).status_code == 200

    tea_receipt = client.post(
        f"/retailer/order-lines/{tea_line['id']}/receipt",
        headers=retailer,
        json={"product_id": tea.id, "units": 3},
    ).json()

    _inspect_for_invoice(demo, order, retailer, {lime.id:0, tea.id:3})
    # Invoicing succeeds even though lime_line had 0 units delivered (no DeliveryReceipt possible).
    inv = client.post(f"/supplier/orders/{order['id']}/invoice", headers=supplier, json={}).json()
    invoice_id = inv["invoice_id"]
    assert inv["net_total"] == "100.00"
    assert len(inv["items"]) == 1

    # Pay full 100.00 first.
    with Session(engine) as db, db.begin():
        pay = PaymentRecord(
            invoice_id=None,
            supplier_order_id=order["id"],
            retailer_id=order["retailer_id"],
            supplier_id=order["supplier_id"],
            payment_reference="BKASH-FULL-TEA",
            provider="bkash",
            payment_phase="full",
            amount=Decimal("100.00"),
            currency="BDT",
            is_test=False,
            confirmation_status="verified",
            confirmed_at=datetime.now(timezone.utc),
        )
        db.add(pay)
    reconciled = client.post(f"/supplier/invoices/{invoice_id}/reconcile", headers=supplier, json={}).json()
    assert reconciled["status"] == "paid"

    # Now execute three 1-unit refund returns (33.33 + 33.33 + 33.34 = 100.00 exact cap) -> status becomes overpaid.
    for idx in range(3):
        ret = client.post(
            "/retailer/returns",
            headers=retailer,
            json={
                "request_id": str(uuid4()),
                "receipt_id": tea_receipt["receipt_id"],
                "quantity": 1,
                "reason": f"Spoiled unit {idx + 1}",
                "remedy": "refund",
            },
        ).json()
        client.post(f"/supplier/returns/{ret['id']}/decision", headers=supplier, json={"decision": "approve", "reason": "Verified"})
        client.post(f"/retailer/returns/{ret['id']}/handover", headers=retailer)
        client.post(f"/retailer/returns/{ret['id']}/settlement", headers=retailer, json={"reference": f"REF-{idx + 1}"})
        adj = client.post(
            f"/supplier/invoices/{invoice_id}/adjustments",
            headers=supplier,
            json={"return_case_id": ret["id"]},
        )
        assert adj.status_code == 201, adj.text

    final_inv = client.get(f"/invoices/{invoice_id}", headers=retailer).json()
    assert final_inv["adjustment_total"] == "100.00"
    assert final_inv["net_total"] == "0.00"
    assert final_inv["paid_amount"] == "100.00"
    assert final_inv["status"] == "overpaid"
    assert [a["amount"] for a in final_inv["adjustments"]] == ["33.33", "33.33", "33.34"]

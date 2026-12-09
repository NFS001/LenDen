from contextlib import closing
import os
import socket
import subprocess
import sys
from time import monotonic, sleep
from uuid import uuid4

import httpx
from sqlalchemy import text
from sqlalchemy.orm import Session

from test_verification import allocations, delivery_date, replacement_path
from test_workflows import CATALOGUE, RETAILER, SUPPLIER, product


def test_uvicorn_real_http_workflow(demo):
    _, engine, password = demo
    with Session(engine) as db:
        schema = db.scalar(text("SELECT current_schema()"))
    assert schema.startswith("lenden_test_")
    # The guarded fixture has already verified this database and created this schema.
    child_env = dict(os.environ, DATABASE_URL=engine.url.render_as_string(hide_password=False),
                     PGOPTIONS=f"-c search_path={schema}")
    with closing(socket.socket()) as address:
        address.bind(("127.0.0.1", 0))
        port = address.getsockname()[1]
    server = subprocess.Popen(
        [sys.executable, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", str(port)],
        env=child_env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    try:
        with httpx.Client(base_url=f"http://127.0.0.1:{port}", trust_env=False, timeout=5) as client:
            deadline = monotonic() + 15
            while monotonic() < deadline:
                assert server.poll() is None, "Uvicorn exited during startup"
                try:
                    health = client.get("/health")
                except httpx.TransportError:
                    sleep(0.1)
                else:
                    break
            else:
                raise AssertionError("Uvicorn did not answer on the test port")
            assert health.status_code == 200 and health.json() == {"status": "ok"}
            assert "Swagger UI" in client.get("/docs").text
            spec = client.get("/openapi.json")
            assert spec.status_code == 200 and f"{SUPPLIER}/{{order_id}}/fulfilment" in spec.json()["paths"]

            def authenticate(alias):
                credentials = {"email": f"{alias}@demo.lenden.invalid", "password": password}
                response = client.post("/auth/login", json=credentials)
                assert response.status_code == 200
                return {"Authorization": f"Bearer {response.json()['access_token']}"}

            ra, sa = authenticate("retailer-a"), authenticate("supplier-a")
            catalogue = client.get(CATALOGUE, headers=ra)
            assert catalogue.status_code == 200
            products = {item["sku"]: item for item in catalogue.json()["items"]}
            lime, orange, rice = (products[sku] for sku in ("DEMO-LIME", "DEMO-ORANGE", "DEMO-RICE"))
            order_response = client.post(RETAILER, headers=ra, json={
                "request_id": str(uuid4()), "items": [{"product_id": lime["id"], "quantity": 4},
                                                     {"product_id": rice["id"], "quantity": 3}],
            })
            assert order_response.status_code == 201
            order, rice_order = order_response.json()
            assert order["supplier_id"] != rice_order["supplier_id"]
            assert (order["requested_total"], rice_order["requested_total"]) == ("432.00", "1095.00")
            assert product(demo, "DEMO-LIME").available_packs == lime["available_packs"]

            def propose(order, confirmed, replacement_quantity):
                result = client.post(f"{SUPPLIER}/{order['id']}/fulfilment", headers=sa, json={
                    "expected_delivery": delivery_date(), "items": [{
                        "item_id": order["items"][0]["id"], "confirmed_packs": confirmed,
                        "replacement": {"product_id": orange["id"], "quantity": replacement_quantity},
                    }],
                })
                assert result.status_code == 200
                assert result.json()["status"] == "replacement_pending"
                return result.json()

            proposal = propose(order, 2, 2)
            assert proposal["confirmed_total"] == "216.00"
            assert product(demo, "DEMO-ORANGE").available_packs == orange["available_packs"]
            approved = client.post(replacement_path(proposal), headers=ra, json={"decision": "approve"})
            assert approved.status_code == 200
            final = client.get(f"{RETAILER}/{order['id']}", headers=ra)
            assert final.status_code == 200
            assert final.json()["status"] == "accepted" and final.json()["confirmed_total"] == "405.00"
            assert final.json()["delivery_stage"] == "not_dispatched"
            assert [event["event"] for event in final.json()["history"]] == [
                "order_placed", "fulfilment_recorded", "replacement_proposed", "replacement_approved",
            ]
            assert allocations(engine, order["id"]) == [(lime["id"], 2), (orange["id"], 2)]

            another = client.post(RETAILER, headers=ra, json={"request_id": str(uuid4()),
                             "items": [{"product_id": lime["id"], "quantity": 2}]})
            assert another.status_code == 201
            order_to_reject, = another.json()
            proposal = propose(order_to_reject, 0, 2)
            rejected = client.post(replacement_path(proposal), headers=ra, json={"decision": "reject"})
            assert rejected.status_code == 200
            assert rejected.json()["status"] == "rejected" and rejected.json()["confirmed_total"] == "0.00"
            assert rejected.json()["history"][-1]["event"] == "replacement_rejected"
            assert allocations(engine, order_to_reject["id"]) == []
            for sku, before, deduction in [("DEMO-LIME", lime, 2), ("DEMO-ORANGE", orange, 2), ("DEMO-RICE", rice, 0)]:
                assert product(demo, sku).available_packs == before["available_packs"] - deduction
    finally:
        if server.poll() is None:
            server.terminate()
        server.wait(timeout=10)

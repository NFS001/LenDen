import json
import os
import socket
import subprocess
import sys
from contextlib import closing
from pathlib import Path
from time import monotonic, sleep

import httpx
import pytest
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session
from test_credit_ledger import correction, ledger_row, payment, resolve

from app.models.complaints import ComplaintDecision
from app.models.invoicing import Invoice, PaymentRecord
from scripts.seed_credit import actors, api, dispatch, scenario, statements


def test_real_http_credit_workflow(demo):
    _, engine, password = demo
    with Session(engine) as db:
        schema = db.scalar(text("SELECT current_schema()"))
    assert schema.startswith("lenden_test_")
    with closing(socket.socket()) as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    env = dict(
        os.environ,
        DATABASE_URL=engine.url.render_as_string(hide_password=False),
        PGOPTIONS=f"-c search_path={schema}",
    )
    server = subprocess.Popen(
        [sys.executable, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", str(port)],
        env=env,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    try:
        with httpx.Client(base_url=f"http://127.0.0.1:{port}", trust_env=False, timeout=10) as client:
            limit = monotonic() + 20
            while monotonic() < limit:
                assert server.poll() is None
                try:
                    assert client.get("/health").json() == {"status": "ok"}
                    break
                except httpx.ConnectError:
                    sleep(0.1)
            else:
                pytest.fail("Uvicorn did not start")
            assert client.get("/docs").status_code == 200
            assert "/agent/orders/{order_id}/inspection" in client.get("/openapi.json").json()["paths"]
            who = actors(client, engine, password)

            def rating(role):
                return api(client, "GET", "/reputation/me", who[role])

            catalogue = lambda: api(client, "GET", "/catalogue/products?search=CREDIT-PACK", who["r"])[
                "items"
            ][0]
            assert catalogue()["supplier_reputation"]["rating"] == 100
            honest, _ = dispatch(client, engine, who, "http-paid", 8)
            order = api(client, "GET", f"/supplier/orders/{honest}", who["s"])
            line = api(client, "GET", f"/orders/{honest}/inspection", who["a"])["lines"][0]
            receipt = statements(client, who, honest, line["allocation_id"], 8, 8, "shortage", "missing")
            facts = ledger_row(client, who, honest)
            assert facts["total"] == "800.00" and rating("r")["rating"] == 100
            balances = []
            for amount in ("300", "500"):
                assert (
                    payment(client, who, facts["invoice_id"], amount, "HTTP-" + amount).status_code
                    == 201
                )
                balances.append(ledger_row(client, who, honest)["outstanding"])
            assert balances == ["500.00", "0.00"]
            late = scenario(client, engine, who, "http-late", "late")
            overdue = ledger_row(client, who, late)
            assert overdue["overdue_amount"] == "1000.00" and rating("r")["rating"] == 90
            supplier_scores = []
            for index in range(2):
                scenario(client, engine, who, f"http-short-{index}", "shortage")
                supplier_scores.append(rating("s")["rating"])
            assert supplier_scores == [90, 80]
            assert catalogue()["supplier_reputation"]["warning"] == "Caution — verified delivery issues."
            d, aid = dispatch(client, engine, who, "http-denial")
            statements(client, who, d, aid, 10, 8, "refusal_witnessed", "refused_receipt")
            api(
                client,
                "POST",
                f"/orders/{d}/inspection-reports",
                who["s"],
                {"description": "Explicit refusal", "evidence": "Signed delivery sheet"},
            )
            denial = ledger_row(client, who, d)
            rep = rating("r")
            assert (rep["rating"], rep["flag"], denial["total"], denial["disputed_amount"]) == (
                40,
                "red",
                "800.00",
                "200.00",
            )
            incoming = api(client, "GET", "/supplier/orders", who["s"])
            assert next(i for i in incoming["items"] if i["id"] == d)["retailer_reputation"] == rep
            assert api(client, "GET", f"/supplier/orders/{d}", who["s"])["retailer_reputation"] == rep
            (report,) = api(client, "GET", f"/orders/{d}/inspection-reports", who["r"])
            appeal = correction(client, who, d, "overturn_report", report_id=report["complaint_id"])
            assert resolve(client, who, d, appeal).status_code == 200
            restored = rating("r")
            assert restored["rating"] == 90 and not restored["serious_receipt_warning"]
            accepted = correction(client, who, d, "accepted_units", allocation_id=aid, new_units=10)
            assert resolve(client, who, d, accepted).status_code == 200
            adjusted = ledger_row(client, who, d)
            assert (adjusted["outstanding"], adjusted["disputed_amount"]) == ("1000.00", "0.00")
            with Session(engine) as db:
                assert db.scalar(select(func.count()).select_from(Invoice)) == 5
                assert db.scalar(select(func.sum(PaymentRecord.amount))) == 800
                assert db.scalar(select(func.count()).select_from(ComplaintDecision)) == 4
            evidence = {
                "ordered": order["items"][0]["quantity"],
                "fulfilled": order["items"][0]["confirmed_packs"],
                "witness": receipt["lines"][0]["correct"],
                "accepted": receipt["lines"][0]["accepted"],
                "unit_pack_price": receipt["lines"][0]["unit_pack_price"],
                "invoice": facts,
                "balances": balances,
                "overdue": overdue,
                "denial": denial,
                "serious": rep,
                "restored": restored,
                "adjusted": adjusted,
                "supplier_scores": supplier_scores,
                "supplier_warning": catalogue()["supplier_reputation"]["warning"],
            }
            if os.getenv("CREDIT_TEST_EVIDENCE"):
                Path(os.environ["CREDIT_TEST_EVIDENCE"]).write_text(
                    json.dumps(evidence, indent=2), encoding="utf-8"
                )
    finally:
        if server.poll() is None:
            server.terminate()
        try:
            server.wait(timeout=8)
        except subprocess.TimeoutExpired:
            server.kill()
            server.wait()

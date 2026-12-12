from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from uuid import uuid4

import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session
from test_workflows import login

from app.models.complaints import ComplaintDecision
from app.models.core import Product
from app.models.invoicing import Invoice, PaymentRecord
from app.models.ledger import (
    Inspection,
    LateIncident,
    LedgerCorrection,
    PaymentVerification,
)
from app.services import credit_policy
from scripts.reconcile_overdue import reconcile_all
from scripts.seed_credit import actors, api, dispatch, seed_scenarios, statements


@pytest.fixture
def credit(demo):
    client, engine, password = demo
    who = actors(client, engine, password)
    return client, engine, who


def run_together(*calls):
    from threading import Barrier

    barrier = Barrier(len(calls))

    def run(fn):
        barrier.wait(timeout=8)
        return fn()

    with ThreadPoolExecutor(len(calls)) as pool:
        return list(pool.map(run, calls))


def payment(client, who, iid, amount, reference):
    return client.post(
        f"/admin/invoices/{iid}/verified-payments",
        headers=who["admin"],
        json={"amount": amount, "reference": reference, "evidence": "Checked bank receipt."},
    )


def ledger_row(client, who, oid):
    invoice = api(client, "POST", f"/retailer/orders/{oid}/invoice", who["r"], {})
    return api(client, "GET", f"/ledger/{invoice['invoice_id']}", who["r"])


def correction(client, who, oid, kind, **target):
    return api(
        client,
        "POST",
        f"/orders/{oid}/ledger-corrections",
        who["r"],
        {
            "request_id": str(uuid4()),
            "kind": kind,
            "reason": "Signed recount or payment evidence.",
            **target,
        },
    )


def resolve(client, who, oid, row):
    return client.put(
        f"/admin/orders/{oid}/ledger-corrections/{row['id']}",
        headers=who["admin"],
        json={"approve": True, "reason": "Independent records reviewed."},
    )


@pytest.mark.parametrize(
    "delivered,correct,accepted,observation,reason,expected,disputed",
    [
        (10, 10, 10, "correct", "accepted", "1000.00", "0.00"),
        (8, 8, 8, "shortage", "missing", "800.00", "0.00"),
        (10, 8, 8, "damaged", "damaged", "800.00", "0.00"),
        (10, 7, 7, "incorrect", "incorrect", "700.00", "0.00"),
        (0, 0, 0, "shortage", "missing", "0.00", "0.00"),
        (10, 10, 8, "refusal_witnessed", "refused_receipt", "800.00", "200.00"),
        (8, 8, 10, "shortage", "accepted", "800.00", "200.00"),
    ],
)
def test_eligible_quantity(
    credit, delivered, correct, accepted, observation, reason, expected, disputed
):
    client, engine, who = credit
    oid, aid = dispatch(client, engine, who, "quantity", delivered)
    with Session(engine) as db, db.begin():
        p = db.get(Product, who["product"])
        stock = p.available_packs
        p.price_per_pack = Decimal("250.75")
    statements(client, who, oid, aid, delivered, accepted, observation, reason, correct)
    facts = ledger_row(client, who, oid)
    assert (facts["total"], facts["outstanding"], facts["disputed_amount"]) == (
        expected,
        expected,
        disputed,
    )
    assert facts["status"] == ("paid" if accepted == 0 else "unpaid")
    with Session(engine) as db:
        assert db.get(Product, who["product"]).available_packs == stock
        assert db.get(Invoice, facts["invoice_id"]).net_total == Decimal(expected)
    assert api(client, "GET", "/reputation/me", who["r"])["rating"] == 100


def test_boundaries_payments_corrections_and_refund(credit, monkeypatch):
    client, engine, who = credit
    oid, aid = dispatch(client, engine, who, "clock")
    issue = datetime(2026, 12, 1, 18, 5, tzinfo=UTC)
    monkeypatch.setattr(credit_policy, "now", lambda: issue)
    statements(client, who, oid, aid, 10, 8, "refusal_witnessed", "refused_receipt")
    facts = ledger_row(client, who, oid)
    iid = facts["invoice_id"]
    end = datetime.fromisoformat(facts["original_deadline"])
    assert str(end.astimezone(credit_policy.DHAKA).date()) == "2026-12-16"
    assert payment(client, who, iid, "300.00", "MAN-300").status_code == 201
    for at, overdue in [
        (end - timedelta(microseconds=1), "0.00"),
        (end, "0.00"),
        (end + timedelta(microseconds=1), "500.00"),
    ]:
        monkeypatch.setattr(credit_policy, "now", lambda boundary=at: boundary)
        assert api(client, "GET", f"/ledger/{iid}", who["r"])["overdue_amount"] == overdue
    run_together(lambda: reconcile_all(engine), lambda: reconcile_all(engine))
    assert payment(client, who, iid, "500", "MAN-500").status_code == 201
    assert (
        api(client, "GET", f"/ledger/{iid}", who["r"])["status"],
        api(client, "GET", "/reputation/me", who["r"])["rating"],
    ) == ("paid", 90)
    extra = correction(client, who, oid, "accepted_units", allocation_id=aid, new_units=10)
    assert resolve(client, who, oid, extra).status_code == 200
    facts = ledger_row(client, who, oid)
    assert (facts["outstanding"], facts["disputed_amount"], facts["overdue_amount"]) == (
        "200.00",
        "0.00",
        "0.00",
    )
    assert datetime.fromisoformat(facts["next_unpaid_deadline"]) > at
    reduced = correction(client, who, oid, "accepted_units", allocation_id=aid, new_units=3)
    assert resolve(client, who, oid, reduced).status_code == 200
    facts = ledger_row(client, who, oid)
    assert (facts["credit_due"], facts["historical_late"], facts["outstanding"]) == (
        "500.00",
        False,
        "0.00",
    )
    with Session(engine) as db:
        assert not db.get(LateIncident, iid).active
        assert db.get(Invoice, iid).subtotal_amount == 800
    assert api(client, "GET", "/reputation/me", who["r"])["rating"] == 100
    with Session(engine) as db:
        pid = db.scalar(select(PaymentRecord.id).filter_by(payment_reference="MAN-500"))
    void = correction(client, who, oid, "void_payment", payment_id=pid)
    assert resolve(client, who, oid, void).status_code == 200
    assert ledger_row(client, who, oid)["verified_paid"] == "300.00"
    with Session(engine) as db:
        assert db.get(PaymentRecord, pid).confirmation_status == "reversed"
        assert db.get(PaymentVerification, pid).verified_by == who["admin_id"]


def test_access_validation_and_atomic_retry(credit, demo):
    client, engine, who = credit
    oid, aid = dispatch(client, engine, who, "privacy")
    raw = {
        "present": True,
        "evidence": "Agent paper record",
        "lines": [{"allocation_id": aid, "delivered": 10, "correct": 10, "observation": "correct"}],
    }
    receipt = {
        "evidence": "Retailer count",
        "lines": [{"allocation_id": aid, "accepted": 10, "reason": "accepted"}],
    }
    wpath = f"/agent/orders/{oid}/inspection"
    rpath = f"/retailer/orders/{oid}/inspection"
    assert client.put(rpath, headers=who["r"], json=receipt).status_code == 409
    assert client.post(f"/supplier/orders/{oid}/invoice", headers=who["s"], json={}).status_code == 409
    assert client.put(wpath, json=raw).status_code == 401
    for role in ["s", "r", "admin"]:
        assert client.put(wpath, headers=who[role], json=raw).status_code == 403
    for key, value in [
        ("delivered", -1),
        ("delivered", 11),
        ("correct", 11),
        ("delivered", 0.5),
        ("correct", True),
        ("allocation_id", aid + 5000),
    ]:
        bad = dict(raw["lines"][0], **{key: value})
        assert client.put(wpath, headers=who["a"], json=dict(raw, lines=[bad])).status_code == 422
    assert client.put(wpath, headers=who["a"], json=dict(raw, lines=raw["lines"] * 2)).status_code == 422
    assert (
        client.put(wpath, headers=who["a"], json=dict(raw, delivery_agent_id=who["agent"])).status_code
        == 422
    )
    with Session(engine) as db:
        assert db.get(Inspection, oid).witnessed_at is None
    assert client.put(wpath, headers=who["a"], json=raw).status_code == 200
    assert (
        client.put(wpath, headers=who["a"], json=dict(raw, evidence="Different note")).status_code == 409
    )
    assert (
        client.put(
            rpath, headers=who["r"], json=dict(receipt, lines=[dict(receipt["lines"][0], accepted=11)])
        ).status_code
        == 422
    )
    assert client.put(rpath, headers=who["r"], json=receipt).status_code == 200
    facts = ledger_row(client, who, oid)
    iid = facts["invoice_id"]
    for alias in ["retailer-a", "supplier-a"]:
        foreign = login(demo, alias)
        for path in [
            f"/ledger/{iid}",
            f"/orders/{oid}/inspection",
            f"/orders/{oid}/inspection-reports",
            f"/orders/{oid}/ledger-corrections",
        ]:
            assert client.get(path, headers=foreign).status_code == 404
        assert api(client, "GET", "/ledger", foreign)["total"] == 0
    for field in ["paid", "due_date", "rating", "price", "balance"]:
        assert (
            client.post(f"/retailer/orders/{oid}/invoice", headers=who["r"], json={field: 1}).status_code
            == 422
        )
    for amount in ["0", "-50", "10.001", "NaN"]:
        assert payment(client, who, iid, amount, "BAD").status_code == 422
    assert payment(client, who, iid, "1001", "BAD").status_code == 409
    for h in [who["r"], who["s"], who["a"]]:
        assert (
            client.post(
                f"/admin/invoices/{iid}/verified-payments",
                headers=h,
                json={"amount": "100", "reference": "CLAIM", "evidence": "Unverified statement"},
            ).status_code
            == 403
        )
    with Session(engine) as db:
        assert not db.scalar(select(func.count()).select_from(PaymentRecord))


def test_parallel_receipt_invoice_payment_and_reference(credit):
    client, engine, who = credit
    oid, aid = dispatch(client, engine, who, "race")
    w = {
        "present": True,
        "evidence": "Independent note",
        "lines": [{"allocation_id": aid, "delivered": 10, "correct": 10, "observation": "correct"}],
    }
    api(client, "PUT", f"/agent/orders/{oid}/inspection", who["a"], w)
    confirm = lambda: client.put(
        f"/retailer/orders/{oid}/inspection",
        headers=who["r"],
        json={
            "evidence": "Signed count",
            "lines": [{"allocation_id": aid, "accepted": 10, "reason": "accepted"}],
        },
    )
    assert [r.status_code for r in run_together(confirm, confirm)] == [200, 200]
    generate = lambda: api(client, "POST", f"/supplier/orders/{oid}/invoice", who["s"], {})["invoice_id"]
    iid, again = run_together(generate, generate)
    assert iid == again
    same = lambda: payment(client, who, iid, "300", "SAME-REF")
    first, second = run_together(same, same)
    assert first.json()["id"] == second.json()["id"]
    competing = run_together(
        lambda: payment(client, who, iid, "500", "REF-B"),
        lambda: payment(client, who, iid, "500", "REF-C"),
    )
    assert sorted(r.status_code for r in competing) == [201, 409]
    assert payment(client, who, iid, "100", "SAME-REF").status_code == 409
    with Session(engine) as db:
        assert db.scalar(select(func.count()).select_from(Invoice)) == 1
        assert db.scalar(select(func.count()).select_from(PaymentVerification)) == 2
        assert db.scalar(select(func.sum(PaymentRecord.amount))) == 800
    assert ledger_row(client, who, oid)["outstanding"] == "200.00"


def test_report_evidence_pending_review_and_races(credit):
    client, engine, who = credit
    oid, aid = dispatch(client, engine, who, "report", 8)
    path = f"/orders/{oid}/inspection-reports"
    allegation = {"description": "Delivery shortage", "evidence": "Signed packing slip"}
    row = api(client, "POST", path, who["r"], allegation)
    rid = row["complaint_id"]
    resolve_path = f"/admin/orders/{oid}/inspection-reports/{rid}"
    verify = lambda: client.put(
        resolve_path,
        headers=who["admin"],
        json={"approve": True, "reason": "Packing record establishes supplier responsibility."},
    )
    assert verify().status_code == 409
    assert api(client, "GET", "/reputation/me", who["s"])["rating"] == 100
    statements(client, who, oid, aid, 8, 8, "shortage", "missing")
    assert (
        api(client, "POST", path, who["r"], dict(allegation, description="Changed description"))[
            "complaint_id"
        ]
        == rid
    )
    assert (
        client.put(
            resolve_path, headers=who["r"], json={"approve": True, "reason": "Self review"}
        ).status_code
        == 403
    )
    assert [r.status_code for r in run_together(verify, verify)] == [200, 200]
    assert api(client, "GET", "/reputation/me", who["s"])["rating"] == 90
    change = correction(client, who, oid, "overturn_report", report_id=rid)
    retry, rev = run_together(verify, lambda: resolve(client, who, oid, change))
    assert retry.status_code in (200, 409) and rev.status_code == 200
    with Session(engine) as db:
        assert (
            db.scalar(select(func.count()).select_from(ComplaintDecision).filter_by(complaint_id=rid))
            == 2
        )
    assert api(client, "GET", "/reputation/me", who["s"])["rating"] == 100
    false = api(client, "POST", path, who["s"], allegation)
    assert false["complaint"]["status"] == "pending_verification"
    assert api(client, "GET", "/reputation/me", who["r"])["rating"] == 100


def test_seed_rerun_thresholds_and_database_history(demo):
    client, engine, password = demo
    ids = seed_scenarios(client, engine, password)
    assert len(ids) == 19
    with Session(engine) as db:

        def counts():
            return [
                db.scalar(select(func.count()).select_from(t))
                for t in (
                    Inspection,
                    Invoice,
                    PaymentRecord,
                    LateIncident,
                    ComplaintDecision,
                    LedgerCorrection,
                )
            ]

        before = counts()
        assert before == [19, 18, 2, 7, 9, 1]
        assert seed_scenarios(client, engine, password) == ids
        assert counts() == before
    for alias, score, flag, warning in [
        ("slow", 80, "yellow", "Caution — late-payment history."),
        ("late", 50, "red", "High risk — repeated late payments."),
        ("short", 50, "red", "High risk — repeated verified delivery issues."),
        ("denial", 50, "red", "Possible fraud — verified receipt discrepancy and refusal."),
        ("buyer", 100, "green", "Good standing."),
    ]:
        from scripts.seed_credit import login as credit_login

        rep = api(client, "GET", "/reputation/me", credit_login(client, alias, password))
        assert (rep["rating"], rep["flag"], rep["warning"]) == (score, flag, warning)

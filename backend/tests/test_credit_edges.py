from datetime import timedelta

import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session
from test_credit_ledger import correction, ledger_row, payment, resolve, run_together

from app.models.complaints import ComplaintDecision
from app.models.core import Business, Order
from app.models.ledger import Inspection, LateIncident, LedgerCorrection
from app.models.returns import DeliveryReceipt
from app.services import credit_policy
from scripts.reconcile_overdue import reconcile_all
from scripts.seed_credit import actors, api, dispatch, scenario, statements


@pytest.fixture
def setup(demo):
    client, engine, password = demo
    return client, engine, actors(client, engine, password)


def test_independent_identity_assignment_and_stages(setup, demo):
    client, engine, who = setup
    oid, aid = dispatch(client, engine, who, "identity")
    body = {"email": "independent@example.com", "name": "Independent Agent", "password": demo[2]}
    path = "/admin/inspection-agents"
    assert client.post(path, headers=who["s"], json=body).status_code == 403
    provision = client.post(path, headers=who["admin"], json=body)
    assert provision.status_code == 201 and set(provision.json()) == {"id", "name"}
    assert client.post(path, headers=who["admin"], json=body).status_code == 409
    assert provision.json() in api(client, "GET", path, who["admin"])
    other = api(client, "POST", "/auth/login", body={"email": body["email"], "password": demo[2]})
    from httpx import Headers

    foreign = Headers({"Authorization": "Bearer " + other["access_token"]})
    assert api(client, "GET", "/agent/inspections", foreign) == []
    assert api(client, "GET", "/agent/inspections", who["a"]) == [oid]
    assert client.get(f"/orders/{oid}/inspection", headers=foreign).status_code == 404
    witness = {
        "present": True,
        "evidence": "Witness note",
        "lines": [{"allocation_id": aid, "delivered": 10, "correct": 10, "observation": "correct"}],
    }
    assert (
        client.put(f"/agent/orders/{oid}/inspection", headers=foreign, json=witness).status_code == 404
    )
    apath = f"/admin/orders/{oid}/inspection-agent"
    assert client.put(apath, headers=who["r"], json={"agent_id": who["retailer"]}).status_code == 403
    assert client.put(apath, headers=who["admin"], json={"agent_id": who["retailer"]}).status_code == 422
    assert (
        client.put(apath, headers=who["admin"], json={"agent_id": provision.json()["id"]}).status_code
        == 409
    )
    from app.models.routing import DeliveryStop

    with Session(engine) as db:
        plan = db.scalar(select(DeliveryStop.plan_id).filter_by(order_id=oid))
    issued = api(client, "POST", f"/supplier/delivery-plans/{plan}/driver-otp", who["s"])
    dispatch_login = api(client, "POST", "/driver/login", body={"plan_id": plan, "otp": issued["otp"]})
    dispatch_only = Headers({"Authorization": "Bearer " + dispatch_login["access_token"]})
    assert client.get("/agent/inspections", headers=dispatch_only).status_code == 401
    with Session(engine) as db, db.begin():
        db.get(Business, who["supplier"]).verified = False
    assert client.get("/ledger", headers=who["s"]).status_code == 403
    with Session(engine) as db, db.begin():
        db.get(Business, who["supplier"]).verified = True
    assert (
        client.put(
            f"/supplier/delivery-plans/{plan}/driver",
            headers=who["s"],
            json={"driver_reference": "Different"},
        ).status_code
        == 409
    )
    # Make the pre-inspection stage explicit in this isolated fixture.
    with Session(engine) as db, db.begin():
        db.get(Order, oid).delivery_stage = "arrived"
    assert (
        client.put(f"/agent/orders/{oid}/inspection", headers=who["a"], json=witness).status_code == 409
    )
    assert (
        client.post(
            f"/orders/{oid}/inspection-reports",
            headers=who["s"],
            json={"description": "Early report", "evidence": "Before inspection"},
        ).status_code
        == 409
    )
    with Session(engine) as db:
        assert db.get(Inspection, oid).witnessed_at is None


@pytest.mark.parametrize(
    "observation,reason,correct,expected",
    [
        ("damaged", "damaged", 8, 200),
        ("incorrect", "incorrect", 8, 200),
        ("substitution", "incorrect", 8, 200),
        ("unclear", "damaged", 8, 409),
        ("damaged", "missing", 8, 409),
        ("correct", "accepted", 10, 409),
    ],
)
def test_resolver_requires_corresponding_evidence(setup, observation, reason, correct, expected):
    client, engine, who = setup
    oid, aid = dispatch(client, engine, who, "responsibility")
    statements(client, who, oid, aid, 10, correct, observation, reason, correct)
    row = api(
        client,
        "POST",
        f"/orders/{oid}/inspection-reports",
        who["r"],
        {"description": "Inspect stock", "evidence": "Loading record supplied"},
    )
    response = client.put(
        f"/admin/orders/{oid}/inspection-reports/{row['complaint_id']}",
        headers=who["admin"],
        json={"approve": True, "reason": "Reviewed origin and transport documents."},
    )
    assert response.status_code == expected
    assert api(client, "GET", "/reputation/me", who["s"])["rating"] == (90 if expected == 200 else 100)
    assert api(client, "GET", "/reputation/me", who["r"])["rating"] == 100


def test_partial_fulfilment_and_contradictory_decisions(setup):
    client, engine, who = setup
    oid, aid = dispatch(client, engine, who, "agreed", delivered=8, confirmed=8)
    view = statements(client, who, oid, aid, 8, 8, "correct", "accepted")
    assert (view["lines"][0]["requested_packs"], view["lines"][0]["missing"]) == (10, 0)
    both = {"description": "Inspect shortage", "evidence": "Filed statement"}
    row = api(client, "POST", f"/orders/{oid}/inspection-reports", who["r"], both)
    path = f"/admin/orders/{oid}/inspection-reports/{row['complaint_id']}"
    assert (
        client.put(
            path, headers=who["admin"], json={"approve": True, "reason": "Original request was ten"}
        ).status_code
        == 409
    )
    assert api(client, "GET", "/reputation/me", who["s"])["rating"] == 100
    oid, aid = dispatch(client, engine, who, "conflicting", 8)
    statements(client, who, oid, aid, 8, 8, "shortage", "missing")
    row = api(client, "POST", f"/orders/{oid}/inspection-reports", who["r"], both)
    path = f"/admin/orders/{oid}/inspection-reports/{row['complaint_id']}"

    def decide(approve):
        return client.put(
            path, headers=who["admin"], json={"approve": approve, "reason": "Review completed."}
        )

    results = run_together(lambda: decide(True), lambda: decide(False))
    assert sorted(r.status_code for r in results) == [200, 409]
    with Session(engine) as db:
        assert (
            db.scalar(
                select(func.count())
                .select_from(ComplaintDecision)
                .filter_by(complaint_id=row["complaint_id"])
            )
            == 1
        )


def test_silence_legitimate_issue_and_unsupported_serious_claim(setup):
    client, engine, who = setup
    oid, aid = dispatch(client, engine, who, "silence")
    report_path = f"/orders/{oid}/inspection-reports"
    report = api(
        client,
        "POST",
        report_path,
        who["s"],
        {"description": "Reported refusal", "evidence": "Supplier invoice note"},
    )
    assert report["complaint"]["status"] == "pending_verification"
    path = f"/admin/orders/{oid}/inspection-reports/{report['complaint_id']}"
    assert (
        client.put(
            path, headers=who["admin"], json={"approve": True, "reason": "Only supplier responded."}
        ).status_code
        == 409
    )
    api(
        client,
        "POST",
        f"/orders/{oid}/complaints",
        who["r"],
        {"description": "Pricing dispute awaiting resolution"},
    )
    statements(client, who, oid, aid, 10, 8, "refusal_witnessed", "refused_receipt")
    (row,) = api(client, "GET", report_path, who["r"])
    assert row["complaint"]["status"] == "pending_verification"
    assert api(client, "GET", "/reputation/me", who["r"])["rating"] == 100
    assert ledger_row(client, who, oid)["outstanding"] == "800.00"


def test_late_settlement_without_maintenance_and_paid_on_time(setup, monkeypatch):
    client, engine, who = setup
    paid = scenario(client, engine, who, "on-time", "paid")
    oid, aid = dispatch(client, engine, who, "late-payment")
    statements(client, who, oid, aid, 10, 10, "correct", "accepted")
    facts = ledger_row(client, who, oid)
    from datetime import datetime

    after = datetime.fromisoformat(facts["original_deadline"]) + timedelta(days=30)
    monkeypatch.setattr(credit_policy, "now", lambda: after)
    assert ledger_row(client, who, paid)["historical_late"] is False
    assert api(client, "GET", f"/ledger/{facts['invoice_id']}", who["r"])["overdue_days"] == 30
    with Session(engine) as db:
        assert db.get(LateIncident, facts["invoice_id"]) is None
    assert payment(client, who, facts["invoice_id"], "1000", "LATE-FULL").status_code == 201
    with Session(engine) as db:
        assert db.get(LateIncident, facts["invoice_id"]).active
    assert api(client, "GET", "/ledger?overdue=true", who["r"])["total"] == 0
    assert reconcile_all(engine) == 2
    assert api(client, "GET", "/reputation/me", who["r"])["rating"] == 90


def test_distinct_incidents_concurrently_and_rating_floor(setup):
    client, engine, who = setup
    values = []
    for i in range(11):
        oid, aid = dispatch(client, engine, who, f"fault-{i}", 8)
        statements(client, who, oid, aid, 8, 8, "shortage", "missing")
        report = api(
            client,
            "POST",
            f"/orders/{oid}/inspection-reports",
            who["r"],
            {"description": "Observed shortage", "evidence": "Dispatch tally"},
        )
        values.append((oid, report["complaint_id"]))

    def verify(pair):
        oid, rid = pair
        return api(
            client,
            "PUT",
            f"/admin/orders/{oid}/inspection-reports/{rid}",
            who["admin"],
            {"approve": True, "reason": "Confirmed short shipment by supplier."},
        )

    run_together(lambda: verify(values[0]), lambda: verify(values[1]))
    rating = lambda: api(client, "GET", "/reputation/me", who["s"])
    assert (rating()["rating"], rating()["flag"]) == (80, "yellow")
    for i, pair in enumerate(values[2:], 3):
        verify(pair)
        assert rating()["rating"] == max(0, 100 - 10 * i)
    assert rating()["flag"] == "red"


def test_financial_permissions_stale_approvals_and_legacy_intake(setup):
    client, engine, who = setup
    oid, aid = dispatch(client, engine, who, "inventory")
    inspection = api(client, "GET", f"/orders/{oid}/inspection", who["r"])
    line = inspection["lines"][0]
    intake = api(
        client,
        "POST",
        f"/retailer/order-lines/{line['order_item_id']}/receipt",
        who["r"],
        {"product_id": line["product_id"], "units": 10},
    )
    assert client.post(f"/supplier/orders/{oid}/invoice", headers=who["s"], json={}).status_code == 409
    statements(client, who, oid, aid, 10, 8, "refusal_witnessed", "refused_receipt")
    assert ledger_row(client, who, oid)["outstanding"] == "800.00"
    first = correction(client, who, oid, "accepted_units", allocation_id=aid, new_units=9)
    stale = correction(client, who, oid, "accepted_units", allocation_id=aid, new_units=10)
    path = f"/admin/orders/{oid}/ledger-corrections/{first['id']}"
    assert (
        client.put(path, headers=who["r"], json={"approve": True, "reason": "Self approval"}).status_code
        == 403
    )
    assert resolve(client, who, oid, first).status_code == 200
    assert resolve(client, who, oid, first).status_code == 200
    assert resolve(client, who, oid, stale).status_code == 409
    assert ledger_row(client, who, oid)["total"] == "900.00"
    with Session(engine) as db:
        assert db.get(DeliveryReceipt, intake["receipt_id"]).units == 10
        assert db.get(LedgerCorrection, stale["id"]).status == "pending"

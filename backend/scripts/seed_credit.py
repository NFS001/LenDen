"""Generate fictional credit cases in a dedicated local demonstration database."""

import os
from datetime import date, timedelta
from decimal import Decimal
from uuid import NAMESPACE_URL, uuid5

from fastapi.testclient import TestClient
from httpx import Headers
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.core.auth import password_hasher
from app.core.db import get_engine
from app.main import app
from app.models.core import (
    Brand,
    Business,
    Order,
    OrderHistory,
    Product,
    StockAllocation,
)
from app.models.delivery import DeliveryProof
from app.models.invoicing import Invoice
from app.models.ledger import Inspection
from app.models.routing import DeliveryPlan, DeliveryStop
from app.services import credit_policy
from scripts.reconcile_overdue import reconcile_all
from scripts.seed import demo_record


def accounts(session, password, retailer="buyer", supplier="seller"):
    if not 12 <= len(password) <= 256:
        raise ValueError("Configure a private development DEMO_PASSWORD first.")
    hashed = password_hasher.hash(password)
    result = {}
    for alias, role in (
        (retailer, "retailer"),
        (supplier, "supplier"),
        ("agent", "agent"),
        ("reviewer", "admin"),
    ):
        email = f"credit-{alias}@demo.lenden.invalid"
        actor = demo_record(
            session,
            Business,
            {"email": email},
            name=f"Fictional Credit {alias.title()}",
            role=role, registration_mode="demo", entrance_lat=23.79, entrance_lng=90.40,
            password_hash=hashed,
            verified=True,
            verification_status="approved",
        )
        if actor.role != role:
            raise ValueError("Fictional demo account role conflict.")
        result[role] = actor.id
    brand = demo_record(session, Brand, {"name": "Fictional Credit Groceries"}, verified=True)
    product = demo_record(
        session,
        Product,
        {"sku": "CREDIT-PACK", "supplier_id": result["supplier"]},
        brand_id=brand.id,
        name="Fictional grocery pack",
        category="Credit demo",
        pack_label="1 pack",
        units_per_pack=1,
        price_per_pack=Decimal("100.00"),
        minimum_packs=1,
        available_packs=10000,
        service_area="Dhaka",
        lead_time_days=1,
    )
    result["product"] = product.id
    return result


def api(client, method, path, headers=None, body=None):
    result = (
        client.request(method, path, headers=headers, json=body)
        if body is not None
        else client.request(method, path, headers=headers)
    )
    if not result.is_success:
        raise RuntimeError(
            f"{method} {path} returned {result.status_code}: {result.json().get('detail')}"
        )
    return result.json()


def login(client, alias, password):
    data = api(
        client,
        "POST",
        "/auth/admin/login" if alias == "reviewer" else "/auth/login",
        body={"email": f"credit-{alias}@demo.lenden.invalid", "password": password},
    )
    return Headers({"Authorization": "Bearer " + data["access_token"]})


def actors(client, engine, password, retailer="buyer", supplier="seller"):
    with Session(engine) as session, session.begin():
        ids = accounts(session, password, retailer, supplier)
    return {
        **ids,
        "admin_id": ids["admin"],
        "r": login(client, retailer, password),
        "s": login(client, supplier, password),
        "a": login(client, "agent", password),
        "admin": login(client, "reviewer", password),
    }


def sample_driver(client, engine, who, oid):
    from app.models.routing import FleetDriver
    from secrets import token_urlsafe
    from datetime import datetime, timezone
    password = token_urlsafe(24)
    phone = f"018{oid:08d}"
    with Session(engine) as db, db.begin():
        person = demo_record(db, FleetDriver, {"supplier_id": who["supplier"], "phone": "+88"+phone},
            name="Fictional driver", vehicle="Pickup", capacity=100, plate=f"TEST-{oid}",
            licence=f"FICTIONAL-{oid}", expires=date.today()+timedelta(days=365),
            invited_at=datetime.now(timezone.utc), is_sample=True, status="approved",
            password_hash=password_hasher.hash(password))
        if not person.is_sample:
            raise ValueError("Expected sample driver")
        person.password_hash = password_hasher.hash(password)
        driver_id = person.id
    logged = api(client, "POST", "/driver/login", body={"phone":phone, "password":password})
    return driver_id, Headers({"Authorization": "Bearer " + logged["access_token"]})


def dispatch(client, engine, who, name, delivered=10, confirmed=10, order_id=None):
    r, s = who["r"], who["s"]
    key = uuid5(NAMESPACE_URL, "lenden.invalid/credit-demo/" + name)
    with Session(engine) as session:
        existing = session.scalar(
            select(Order.id).where(
                Order.request_id == key,
                Order.retailer_id == who["retailer"],
                Order.supplier_id == who["supplier"],
            )
        )
    existing = order_id or existing
    if existing:
        order = api(client, "GET", f"/retailer/orders/{existing}", r)
    else:
        (order,) = api(
            client,
            "POST",
            "/retailer/orders",
            r,
            {"request_id": str(key), "payment_method":"cod", "items": [{"product_id": who["product"], "quantity": 10}]},
        )
    oid = order["id"]
    line_id = order["items"][0]["id"]
    if order["status"] == "pending":
        order = api(
            client,
            "POST",
            f"/supplier/orders/{oid}/fulfilment",
            s,
            {
                "expected_delivery": str(date.today() + timedelta(days=2)),
                "items": [{"item_id": line_id, "confirmed_packs": confirmed}],
            },
        )
    with Session(engine) as session:
        stop = session.scalar(select(DeliveryStop).filter_by(order_id=oid))
        plan_id = stop.plan_id if stop else None
        has_proof = session.get(DeliveryProof, oid) is not None
    if not has_proof:
        driver_id, driver = sample_driver(client,engine,who,oid)
        who["driver"] = driver
    if plan_id is None:
        plan = api(
            client,
            "POST",
            "/supplier/delivery-plans",
            s,
            {
                "driver_id": driver_id,
                "delivery_date": order["expected_delivery"],
                "area": "Dhaka",
                "capacity_packs": confirmed,
                "stops": [{"order_id": oid, "latitude": 23.79, "longitude": 90.40}],
            },
        )
        plan_id = plan["id"]
    inspection = api(
        client, "PUT", f"/admin/orders/{oid}/inspection-agent", who["admin"], {"agent_id": who["agent"]}
    )
    if not has_proof:
        stages = ["on_route", "arrived"] if order["delivery_stage"] == "not_dispatched" else ["arrived"]
        for stage in stages:
            api(client, "PUT", f"/driver/orders/{oid}/delivery/status", driver, {"stage": stage})
        api(
            client,
            "PUT",
            f"/driver/orders/{oid}/delivery/proof",
            driver,
            {
                "otp": api(client, "POST", f"/retailer/orders/{oid}/delivery/otp", who["r"], {})["code"],
                "recipient": "Fictional shopkeeper",
                "quantities": [{"line_id": line_id, "product_id": who["product"], "units": delivered}],
            },
        )
    return oid, inspection["lines"][0]["allocation_id"]


def statements(client, who, oid, allocation, delivered, accepted, observation, reason, correct=None):
    witness = {
        "present": True,
        "evidence": "Fictional signed inspection note",
        "lines": [
            {
                "allocation_id": allocation,
                "delivered": delivered,
                "correct": delivered if correct is None else correct,
                "observation": observation,
            }
        ],
    }
    receipt = {
        "evidence": "Fictional retailer statement",
        "lines": [{"allocation_id": allocation, "accepted": accepted, "reason": reason}],
    }
    api(client, "PUT", f"/agent/orders/{oid}/inspection", who["a"], witness)
    return api(client, "PUT", f"/retailer/orders/{oid}/inspection", who["r"], receipt)


def scenario(client, engine, who, name, kind):
    delivered = 8 if kind in ("shortage", "rejected") else 10
    oid, aid = dispatch(client, engine, who, name, delivered)
    reports = f"/orders/{oid}/inspection-reports"
    payload = {
        "description": "Fictional inspection disagreement",
        "evidence": "Fictional delivery evidence file",
    }
    if kind == "pending":
        api(client, "POST", reports, who["s"], payload)
        return oid
    denial = kind in ("denial", "overturned")
    reason = "refused_receipt" if denial else "missing" if delivered < 10 else "accepted"
    observation = "refusal_witnessed" if denial else "shortage" if delivered < 10 else "correct"
    statements(client, who, oid, aid, delivered, 8 if denial else delivered, observation, reason)
    invoice = api(client, "POST", f"/retailer/orders/{oid}/invoice", who["r"], {})
    iid = invoice["invoice_id"]
    if kind in ("paid", "partial"):
        api(
            client,
            "POST",
            f"/admin/invoices/{iid}/verified-payments",
            who["admin"],
            {
                "amount": "300.00" if kind == "partial" else "1000.00",
                "reference": "FICTIONAL-" + name,
                "evidence": "Local fictional manual bank statement",
            },
        )
    if kind == "late":
        # Age only this dedicated fictional fixture, once. Public APIs never accept a deadline.
        with Session(engine) as session, session.begin():
            row = session.get(Invoice, iid, with_for_update=True)
            if row.due_date >= credit_policy.now().astimezone(credit_policy.DHAKA).date():
                offset = timedelta(days=30)
                order = session.get(Order, oid)
                inspection = session.get(Inspection, oid)
                stop = session.get(DeliveryStop, inspection.stop_id)
                plan = session.get(DeliveryPlan, stop.plan_id)
                order.created_at -= offset
                order.expected_delivery -= offset
                plan.delivery_date -= offset
                session.get(DeliveryProof, oid).delivered_at -= offset
                inspection.assigned_at -= offset
                inspection.witnessed_at -= offset
                inspection.confirmed_at -= offset
                for event in order.history:
                    event.at -= offset
                for allocation in session.scalars(
                    select(StockAllocation).where(
                        StockAllocation.item_id.in_([line.id for line in order.items])
                    )
                ):
                    allocation.allocated_at -= offset
                row.issued_at -= offset
                row.invoice_number = f"INV-{row.issued_at:%Y%m%d}-{row.id:06d}"
                row.due_date = credit_policy.due_date(row.issued_at)
    if kind in ("shortage", "rejected", "denial", "overturned"):
        row = api(client, "POST", reports, who["s"] if denial else who["r"], payload)
        rid = row["complaint_id"]
        if kind in ("shortage", "rejected"):
            api(
                client,
                "PUT",
                f"/admin/orders/{oid}/inspection-reports/{rid}",
                who["admin"],
                {
                    "approve": kind == "shortage",
                    "reason": "Reviewed fictional loading record and agent statement.",
                },
            )
        if kind == "overturned":
            request = api(
                client,
                "POST",
                f"/orders/{oid}/ledger-corrections",
                who["r"],
                {
                    "request_id": str(uuid5(NAMESPACE_URL, name)),
                    "kind": "overturn_report",
                    "report_id": rid,
                    "reason": "Fictional recording clarified a misunderstanding.",
                },
            )
            api(
                client,
                "PUT",
                f"/admin/orders/{oid}/ledger-corrections/{request['id']}",
                who["admin"],
                {"approve": True, "reason": "Reviewed both original statements and the recording."},
            )
    return oid


def seed_scenarios(client, engine, password):
    # Serialize separate CLI runs, including the multiple HTTP transactions below.
    groups = [
        ("buyer", "seller", ["paid", "unpaid", "partial", "pending", "rejected", "overturned"]),
        ("slow", "seller", ["late"] * 2),
        ("late", "seller", ["late"] * 5),
        ("buyer", "short", ["shortage"] * 5),
        ("denial", "seller", ["denial"]),
    ]
    result = {}
    with engine.connect() as guard:
        guard.execute(text("SELECT pg_advisory_lock(47112003)"))
        try:
            for buyer, seller, kinds in groups:
                who = actors(client, engine, password, buyer, seller)
                for index, kind in enumerate(kinds):
                    name = f"{buyer}-{seller}-{kind}-{index + 1}"
                    key = uuid5(NAMESPACE_URL, "lenden.invalid/credit-demo/" + name)
                    with Session(engine) as session:
                        done = session.scalar(
                            select(Order.id)
                            .join(OrderHistory)
                            .where(
                                Order.request_id == key,
                                Order.retailer_id == who["retailer"],
                                OrderHistory.event == "credit_demo_prepared",
                            )
                        )
                    if done is None:
                        done = scenario(client, engine, who, name, kind)
                        with Session(engine) as session, session.begin():
                            order = session.get(Order, done)
                            session.add(
                                OrderHistory(
                                    order_id=done,
                                    actor_id=who["admin_id"],
                                    event="credit_demo_prepared",
                                    status=order.status,
                                    detail="Fictional demonstration prepared.",
                                )
                            )
                    result[name] = done
            reconcile_all(engine)
        finally:
            guard.execute(text("SELECT pg_advisory_unlock(47112003)"))
    return result


if __name__ == "__main__":
    engine = get_engine()
    url = engine.url
    if (
        url.host not in {"127.0.0.1", "localhost", "::1"}
        or url.query
        or not (url.database or "").startswith(("lenden_demo", "lenden_test"))
    ):
        raise SystemExit(
            "Use a dedicated local lenden_demo or lenden_test database for fictional scenarios."
        )
    with TestClient(app) as client:
        for name, order_id in seed_scenarios(
            client, engine, os.environ.get("DEMO_PASSWORD", "")
        ).items():
            print(f"{name} -> order {order_id}")

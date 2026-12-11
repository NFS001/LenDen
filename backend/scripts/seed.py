"""Create LenDen's fictional demo records in the configured development database."""

from datetime import datetime, timedelta, timezone
from decimal import Decimal
import os
from uuid import NAMESPACE_URL, uuid5

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.core.auth import password_hasher
from app.core.db import get_engine
from app.services.fulfilment import fulfil_order
from app.models.core import Brand, Business, Offer, Order, Product, ReorderRecommendation
from app.services.orders import create_orders
from app.views.common import Fulfilment, OrderCreate


def demo_record(session, model, lookup, **values):
    record = session.scalar(select(model).filter_by(**lookup))
    if record is None:
        record = model(**lookup, **values)
        session.add(record)
        session.flush()
    return record


def seed_demo(session, password):
    if not 12 <= len(password) <= 256:
        raise ValueError("Set a local DEMO_PASSWORD of 12 to 256 characters before seeding.")
    # Serialise concurrent runs. Existing demo fields and order progress stay intact.
    session.execute(text("SELECT pg_advisory_xact_lock(47112026)"))
    hashed = password_hasher.hash(password)
    accounts = {}
    for alias, name, role, flexible in [
        ("retailer-a", "LenDen Demo Corner Shop", "retailer", False),
        ("retailer-b", "LenDen Demo Market", "retailer", False),
        ("supplier-a", "LenDen Demo Beverage Supply", "supplier", True),
        ("supplier-b", "LenDen Demo Pantry Supply", "supplier", False),
    ]:
        record = demo_record(
            session, Business, {"email": f"{alias}@demo.lenden.invalid"},
            name=name, role=role, password_hash=hashed, verified=True, verification_status="approved", registration_mode="demo",
            entrance_lat=23.79 if role == "retailer" else None,
            entrance_lng=90.40 if role == "retailer" else None,
            allows_pending_edits=flexible, allows_pending_cancellations=flexible,
        )
        if record.role != role:
            raise ValueError("A demo account address is already assigned to a different role.")
        accounts[alias] = record

    drinks = demo_record(session, Brand, {"name": "LenDen Demo River Pop"}, verified=True)
    pantry = demo_record(session, Brand, {"name": "LenDen Demo Harvest"}, verified=True)
    products = {}
    product_rows = [
        ("DEMO-LIME", "Demo Lime Soda", "Beverages", "12 x 330 ml", 12, "120.00", 80, 2, "supplier-a", drinks),
        ("DEMO-ORANGE", "Demo Orange Soda", "Beverages", "6 x 500 ml", 6, "94.50", 40, 1, "supplier-a", drinks),
        ("DEMO-TEA", "Demo Iced Tea", "Beverages", "24 x 250 ml", 24, "210.00", 1, 1, "supplier-a", drinks),
        ("DEMO-MANGO", "Demo Mango Juice", "Beverages", "6 x 250 ml", 6, "105.00", 0, 1, "supplier-a", drinks),
        ("DEMO-RICE", "Demo Rice", "Grains", "5 x 1 kg", 5, "365.00", 60, 3, "supplier-b", pantry),
        ("DEMO-LENTILS", "Demo Red Lentils", "Pulses", "10 x 500 g", 10, "310.00", 24, 1, "supplier-b", pantry),
    ]
    for sku, name, category, label, units, price, stock, minimum, supplier_alias, brand in product_rows:
        products[sku] = demo_record(
            session, Product, {"supplier_id": accounts[supplier_alias].id, "sku": sku},
            brand_id=brand.id, name=name, category=category, pack_label=label, units_per_pack=units,
            price_per_pack=Decimal(price), available_packs=stock, minimum_packs=minimum,
            service_area="Dhaka", lead_time_days=2 if supplier_alias == "supplier-a" else 3,
        )

    now = datetime.now(timezone.utc)
    lime = products["DEMO-LIME"]
    for code, label, percent, packs, days in [
        ("DEMO-LIME-10", "Demo bulk lime discount", "10.00", 4, 90),
        ("DEMO-LIME-OLD", "Demo expired promotion", "50.00", 2, -1),
    ]:
        demo_record(session, Offer, {"product_id": lime.id, "code": code}, label=label,
                    percent_off=Decimal(percent), minimum_packs=packs, expires_at=now + timedelta(days=days))

    retailer_a, retailer_b = accounts["retailer-a"], accounts["retailer-b"]
    rice = products["DEMO-RICE"]
    for retailer, product, packs in [(retailer_a, lime, 4), (retailer_b, rice, 3)]:
        demo_record(session, ReorderRecommendation,
                    {"retailer_id": retailer.id, "product_id": product.id}, suggested_packs=packs)

    for scenario, retailer, product, quantity, confirmed, replacement_sku in [
        ("pending", retailer_a, lime, 4, None, None),
        ("accepted", retailer_a, rice, 3, 3, None),
        ("partial", retailer_b, lime, 4, 2, None),
        ("proposal", retailer_a, lime, 3, 1, "DEMO-ORANGE"),
        ("rejected", retailer_b, rice, 3, 0, None),
    ]:
        request_id = uuid5(NAMESPACE_URL, f"lenden.invalid/demo/orders/{scenario}")
        existing = session.scalar(select(Order.id).where(
            Order.retailer_id == retailer.id, Order.request_id == request_id,
        ))
        if existing is not None:
            continue
        order, = create_orders(session, retailer, OrderCreate(
            request_id=request_id, items=[{"product_id": product.id, "quantity": quantity}],
        ))
        if confirmed is not None:
            line = {"item_id": order.items[0].id, "confirmed_packs": confirmed}
            if replacement_sku:
                line["replacement"] = {"product_id": products[replacement_sku].id,
                                       "quantity": quantity - confirmed}
            data = Fulfilment(
                items=[line],
                expected_delivery=(now + timedelta(days=4)).date() if confirmed or replacement_sku else None,
            )
            fulfil_order(session, product.supplier, order, data)


def main():
    password = os.environ.get("DEMO_PASSWORD", "")
    if password.startswith("REPLACE_"):
        raise SystemExit("Replace the DEMO_PASSWORD placeholder in .env first.")
    with Session(get_engine()) as session, session.begin():
        seed_demo(session, password)
    print("LenDen demo records are ready. Previously seeded records were preserved.")


if __name__ == "__main__":
    main()

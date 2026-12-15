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
from app.models.routing import FleetDriver
from app.models.inventory import StockBalance, StockMovement
from app.services.orders import create_orders
from app.views.common import Fulfilment, OrderCreate


def demo_record(session, model, lookup, **values):
    record = session.scalar(select(model).filter_by(**lookup))
    if record is None:
        record = model(**lookup, **values)
        session.add(record)
        session.flush()
    return record


def seed_fleet(session):
    for alias, name, vehicle, capacity, number in [
        ("supplier-a", "Rafiq Hasan", "Mini pickup", 40, 1),
        ("supplier-a", "Sadia Akter", "Covered van", 100, 2),
        ("supplier-b", "Imran Ali", "Pickup", 80, 3),
    ]:
        supplier = session.scalar(select(Business).filter_by(email=f"{alias}@demo.lenden.invalid",
                                  registration_mode="demo", role="supplier"))
        if supplier:
            now = datetime.now(timezone.utc)
            demo_record(session, FleetDriver, {"supplier_id": supplier.id, "phone": f"+880170000000{number}"},
                        password_hash=supplier.password_hash, name=name, vehicle=vehicle, capacity=capacity, plate=f"DEMO-{number:04}",
                        licence=f"SAMPLE-{number}", expires=now.date()+timedelta(days=730),
                        invited_at=now, is_sample=True, status="approved")


def seed_demo(session, password, *, reset_by=None):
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
        if record.registration_mode != "demo":
            raise ValueError("Demo account belongs to another environment.")
        if not record.trade_license_no:
            record.trade_license_no = "TL-DEMO-" + alias.upper()
        accounts[alias] = record

    seed_fleet(session)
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
    uthan = demo_record(session, Brand, {"name": "Uthan"}, verified=True)
    shonar = demo_record(session, Brand, {"name": "Shonar"}, verified=True)
    unilever = demo_record(session, Brand, {"name": "Unilever"}, verified=True)
    pran = demo_record(session, Brand, {"name": "PRAN"}, verified=True)
    product_rows.extend([
        ("DEMO-POTATA", "PRAN Potata Spicy Biscuits", "Snacks", "12 packets", 12, "360.00", 45, 1, "supplier-b", pran),
        ("DEMO-UTHAN-DAL", "Uthan Red Lentils", "Pulses", "12 × 500 g", 12, "720.00", 35, 1, "supplier-b", uthan),
        ("DEMO-UTHAN-TEA", "Uthan Sylhet Black Tea", "Tea", "12 × 200 g", 12, "1180.00", 40, 1, "supplier-a", uthan),
        ("DEMO-SHONAR-OIL", "Shonar Mustard Oil", "Cooking oils", "6 × 500 ml", 6, "680.00", 24, 1, "supplier-b", shonar),
        ("DEMO-SHONAR-BIS", "Shonar Tea Biscuits", "Snacks", "24 × 80 g", 24, "430.00", 42, 2, "supplier-b", shonar),
        ("DEMO-RIN-500G", "Rin Advanced Washing Powder (0.5 kg)", "Household", "12 × 0.5 kg", 12, "840.00", 30, 1, "supplier-a", unilever),
        ("DEMO-RIN-1KG", "Rin Advanced Washing Powder (1 kg)", "Household", "6 × 1 kg", 6, "810.00", 25, 1, "supplier-a", unilever),
    ])
    presentation = {
        "DEMO-POTATA": ("প্রাণ পটাটা ঝাল বিস্কুট", "potata.png"),
        "DEMO-UTHAN-DAL": ("উঠান মসুর ডাল", "lentils"),
        "DEMO-UTHAN-TEA": ("উঠান সিলেটের চা", "tea"),
        "DEMO-SHONAR-OIL": ("সোনার সরিষার তেল", "mustard-oil"),
        "DEMO-SHONAR-BIS": ("সোনার চা বিস্কুট", "biscuits"),
        "DEMO-RIN-500G": ("রিন অ্যাডভান্সড ওয়াশিং পাউডার (০.৫ কেজি)", "rin-500g.png"),
        "DEMO-RIN-1KG": ("রিন অ্যাডভান্সড ওয়াশিং পাউডার (১ কেজি)", "rin-1kg.webp"),
    }
    presentation.update({
        "DEMO-LIME": ("লেবুর সোডা", "lime"),
        "DEMO-ORANGE": ("কমলার সোডা", "orange"),
        "DEMO-TEA": ("ঠান্ডা চা", "iced-tea"),
        "DEMO-MANGO": ("আমের জুস", "mango-juice"),
        "DEMO-RICE": ("চাল", "rice"),
        "DEMO-LENTILS": ("মসুর ডাল", "harvest-lentils"),
    })
    for sku, name, category, label, units, price, stock, minimum, supplier_alias, brand in product_rows:
        products[sku] = demo_record(
            session, Product, {"supplier_id": accounts[supplier_alias].id, "sku": sku},
            unit="kg" if sku == "DEMO-RICE" else "piece",
            brand_id=brand.id, name=name, category=category, pack_label=label, units_per_pack=units,
            price_per_pack=Decimal(price), available_packs=stock, minimum_packs=minimum,
            service_area="Dhaka", lead_time_days=2 if supplier_alias == "supplier-a" else 3,
        )

        product = products[sku]
        name_bn, image = presentation[sku]
        if sku in ("DEMO-RIN-500G", "DEMO-RIN-1KG"):
            product.brand_id = unilever.id
            if product.image_path == "/products/rin.png":
                product.image_path = f"/products/{image}"
        product.name_bn = product.name_bn or name_bn
        product.image_path = product.image_path or (f"/products/{image}" if "." in image else f"/products/{image}.webp")

    # Retire the previous demo-only selector once no products still depend on it.
    session.flush()
    old_rin = session.scalar(select(Brand).filter_by(name="Rin"))
    if old_rin and not session.scalar(select(Product.id).filter_by(brand_id=old_rin.id).limit(1)):
        old_rin.verified = False

    old_mango = session.scalar(select(Product).filter_by(supplier_id=accounts["supplier-a"].id, sku="DEMO-FAZLI"))
    if old_mango:
        old_mango.active = False
    potata = products["DEMO-POTATA"]
    if potata.image_path == "/products/potata.webp":
        potata.image_path = "/products/potata.png"

    now = datetime.now(timezone.utc)
    lime = products["DEMO-LIME"]
    for sku, code, label, percent, packs, days in [
        ("DEMO-LIME", "DEMO-LIME-10", "Demo bulk lime discount", "10.00", 4, 12),
        ("DEMO-LIME", "DEMO-LIME-OLD", "Demo expired promotion", "50.00", 2, -1),
        ("DEMO-POTATA", "DEMO-POTATA-15", "Potata festive bulk deal", "15.00", 2, 5),
        ("DEMO-RIN-1KG", "DEMO-RIN-12", "Rin 1kg wholesale save", "12.00", 2, 3),
    ]:
        values = dict(label=label, percent_off=Decimal(percent), minimum_packs=packs,
                      expires_at=now + timedelta(days=days))
        offer = demo_record(session, Offer, {"product_id": products[sku].id, "code": code}, **values)
        if reset_by and days > 0:
            for field, value in values.items():
                setattr(offer, field, value)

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

    # A separately purchased loose good, independent of supplier rice deliveries.
    loose = session.scalar(select(StockBalance).filter_by(
        store_id=str(retailer_a.id), sku_id="local-demo-rice"))
    if loose is None:
        loose = StockBalance(store_id=str(retailer_a.id), sku_id="local-demo-rice",
                             local_name="Loose rice", unit="kg", quantity=25)
        session.add(loose)
        session.flush()
        session.add(StockMovement(item_id=loose.item_id, actor_id=retailer_a.id,
                                  actor_name=retailer_a.name, movement_type="purchase_received",
                                  quantity_change=25))

    # Seed starter store inventory & sales history for demo retailer-a (idempotent)
    starter_inventory = [
        ("DEMO-POTATA", 6, 30, 24),
        ("DEMO-LIME", 4, 24, 20),
        ("DEMO-SHONAR-OIL", 28, 30, 2),
        ("DEMO-UTHAN-TEA", 42, 48, 6),
    ]
    for sku, on_hand, received, sold in starter_inventory:
        product = products.get(sku)
        if product is None:
            continue
        existing = session.scalar(
            select(StockBalance).filter_by(store_id=str(retailer_a.id), sku_id=str(product.id)).with_for_update()
        )
        if existing is not None and reset_by and existing.quantity != on_hand:
            session.add(StockMovement(item_id=existing.item_id, actor_id=reset_by.id,
                                      actor_name=reset_by.name, movement_type="demo_reset",
                                      quantity_change=on_hand - existing.quantity))
            existing.quantity = on_hand
        if existing is None:
            bal = StockBalance(
                store_id=str(retailer_a.id),
                sku_id=str(product.id),
                unit=product.unit, local_name=product.name,
                quantity=on_hand,
            )
            session.add(bal)
            session.flush()
            session.add_all([
                StockMovement(
                    actor_id=retailer_a.id,
                    actor_name=retailer_a.owner_name,
                    item_id=bal.item_id,
                    movement_type="purchase_received",
                    quantity_change=received,
                    recorded_at=now - timedelta(days=3),
                ),
                StockMovement(
                    actor_id=retailer_a.id,
                    actor_name=retailer_a.owner_name,
                    item_id=bal.item_id,
                    movement_type="sale",
                    quantity_change=-sold,
                    recorded_at=now - timedelta(days=1),
                ),
            ])


def main():
    password = os.environ.get("DEMO_PASSWORD", "")
    if password.startswith("REPLACE_"):
        raise SystemExit("Replace the DEMO_PASSWORD placeholder in .env first.")
    with Session(get_engine()) as session, session.begin():
        if os.environ.get("LENDEN_CATALOGUE") == "market":
            from scripts.market import market
            market(session, password)
        else:
            seed_demo(session, password)
    print("LenDen demo records are ready. Previously seeded records were preserved.")


if __name__ == "__main__":
    main()

"""Provision an empty local grocery workspace. Never reset existing transactions."""
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from io import BytesIO
import json
from pathlib import Path

from PIL import Image, ImageOps
from sqlalchemy import insert, select, text
from random import Random
from zoneinfo import ZoneInfo
from app.services.neighbourhoods import DHAKA_AREAS

from app.core.auth import password_hasher
from app.core.environment import registration_mode
from app.models.core import Business, Brand, Product, Offer
from app.models.inventory import StockBalance, StockMovement
from app.models.routing import FleetDriver


# Product key -> (discount percentage, minimum wholesale packs).
MARKET_OFFERS = {
    "potata": (5, 3), "rin": (5, 3), "tea200": (5, 3),
    "pure-salt": (4, 3), "facial": (6, 2), "crackers": (10, 4),
    "oil": (3, 2), "maggi4": (8, 3), "mojo250": (7, 2),
    "ruchi": (6, 3), "teer-atta": (4, 2),
}


def logo(filename):
    with Image.open(Path(__file__).parents[1] / "app/market_logos" / filename) as source:
        mark = ImageOps.contain(source.convert("RGBA"), (224, 200))
        canvas = Image.new("RGB", (256, 256), "white")
        canvas.paste(mark, ((256-mark.width)//2, (256-mark.height)//2), mark)
        out = BytesIO()
        canvas.save(out, "JPEG", quality=95)
        return out.getvalue()


def market(session, password):
    if registration_mode() != "demo" or not 12 <= len(password) <= 256:
        raise ValueError("A local workspace and configured password are required.")
    session.execute(text("SELECT pg_advisory_xact_lock(47112026)"))
    if session.scalar(select(Business.id).where(Business.email == "pran@lenden.test")):
        seed_neighbourhoods(session, password)
        return
    if session.scalar(select(Business.id).limit(1)):
        raise ValueError("Use an empty database for the grocery catalogue.")
    # Keep legacy account tokens from identifying newly provisioned users.
    for table in ("businesses", "fleet_drivers"):
        session.execute(text("SELECT setval(pg_get_serial_sequence(:name, 'id'), 10001, false)"), {"name":table})
    config = json.loads(Path(__file__).with_name("grocery.json").read_text(encoding="utf8"))
    now = datetime.now(timezone.utc)
    hashed = password_hasher.hash(password)

    def account(alias, name, role, **values):
        row = Business(name=name, email=alias+"@lenden.test", password_hash=hashed,
                       role=role, verified=True, registration_mode="demo", verification_status="approved",
                       area="Dhaka", trade_license_no="TL-DHK-"+alias.upper(), **values)
        session.add(row)
        session.flush()
        return row

    shops = [
        account("rahman", "Rahman General Store", "retailer", entrance_lat=23.7902,
                entrance_lng=90.4021, address="Banani, Dhaka"),
        account("karim", "Karim Traders", "retailer", entrance_lat=23.7941,
                entrance_lng=90.4059, address="Gulshan, Dhaka")
    ]
    companies = {}
    for number, (alias, name, label, driver, filename) in enumerate(config["companies"], 1):
        supplier = account(alias, name, "supplier", profile_photo=logo(filename),
                           allows_pending_edits=True, allows_pending_cancellations=True)
        brand = Brand(name=label, verified=True)
        session.add(brand)
        session.flush()
        companies[alias] = supplier.id, brand.id
        session.add(FleetDriver(supplier_id=supplier.id, phone=f"+88017000000{number:02d}",
                    name=driver, password_hash=hashed, vehicle="Covered van", capacity=100,
                    plate=f"DHA-{number:04}", licence=f"DL-DHK-{number:05}", status="approved",
                    is_sample=True, expires=now.date()+timedelta(days=730), invited_at=now))

    for i, (alias, key, name, bn, size, price, category, label, opening, image) in enumerate(config["products"]):
        supplier, brand = companies[alias]
        # Indicative wholesale unit cost, with a larger margin for snacks.
        ratio = Decimal("0.80") if category in ("Beverages", "Biscuits & Snacks") else Decimal("0.90")
        product = Product(supplier_id=supplier, brand_id=brand, sku="BD-"+key.upper(),
                          name=name, name_bn=bn, image_path=image, category=category,
                          unit="piece", selling_label=label, retail_price=price,
                          pack_label=f"{size} × {label}", units_per_pack=size,
                          price_per_pack=Decimal(price)*size*ratio, minimum_packs=1,
                          available_packs=50+i, lead_time_days=2, service_area="Dhaka")
        session.add(product)
        session.flush()
        if key in MARKET_OFFERS:
            percent, minimum = MARKET_OFFERS[key]
            session.add(Offer(product_id=product.id, code=f"{key.upper()}{percent}",
                              label=f"Save {percent}% on {minimum}+ packs",
                              percent_off=percent, minimum_packs=minimum,
                              expires_at=now+timedelta(days=90)))
        for shop, count in zip(shops, (opening, 4+i%19 if i%2 else "-")):
            if count == "-":
                continue
            balance = StockBalance(store_id=str(shop.id), sku_id=str(product.id),
                                   unit="piece", local_name=name, quantity=int(count))
            session.add(balance)
            session.flush()
            sold = 12 if int(count) <= 6 else 3
            for kind, qty, days in [("purchase_received", int(count)+sold, 3), ("sale", -sold, 1)]:
                session.add(StockMovement(item_id=balance.item_id, actor_id=shop.id, actor_name=shop.name,
                            movement_type=kind, quantity_change=qty, recorded_at=now-timedelta(days=days)))


    session.flush()
    seed_neighbourhoods(session, password)


def seed_neighbourhoods(session, password):
    for alias, area in [("rahman", "Banani"), ("karim", "Gulshan")]:
        shop = session.scalar(select(Business).filter_by(email=alias+"@lenden.test", role="retailer"))
        if shop and shop.area == "Dhaka" and shop.address == area+", Dhaka":
            shop.area = area

    names = [
        "Bithi", "Nahar", "Shapla", "Nandan", "Apon", "Meghna", "Sathi", "Rupa", "Kiron",
        "Biswas", "Uday", "Shaheen", "Nirala", "Bismillah", "Mitali", "Tara", "Asha", "Milon",
        "Shobuj", "Nodi", "Sonali", "Arif", "Shuvo", "Moni", "Nobin", "Orchid", "Parvez",
        "Babul", "Salam", "Shanto", "Rafi", "Alif", "Jui", "Hasan", "Tulip", "Borna",
    ]
    emails = set(session.scalars(select(Business.email).where(Business.email.like("local-%@lenden.test"))))
    products = session.scalars(select(Product).join(Business, Product.supplier_id == Business.id)
                               .where(Business.email.like("%@lenden.test"), Product.sku.startswith("BD-"))
                               .order_by(Product.id)).all()
    now = datetime.now(ZoneInfo("Asia/Dhaka"))
    hashed = None
    for index, name in enumerate(names):
        area_index, slot = divmod(index, 3)
        area = list(DHAKA_AREAS)[area_index]
        alias = "local-"+name.lower()
        if alias+"@lenden.test" in emails:
            continue
        hashed = hashed or password_hasher.hash(password)
        lat, lng = DHAKA_AREAS[area]
        shop = Business(name=name+[" General Store", " Traders", " Grocery"][slot],
                        email=alias+"@lenden.test", role="retailer", password_hash=hashed,
                        verified=True, registration_mode="demo", verification_status="approved",
                        area=area, address=f"Road {slot+1}, {area}, Dhaka",
                        entrance_lat=lat+(slot-1)*0.001, entrance_lng=lng+(.001 if slot==1 else -.001),
                        trade_license_no="TL-DHK-"+alias.upper())
        session.add(shop)
        session.flush()
        balances = [StockBalance(store_id=str(shop.id), sku_id=str(p.id), unit=p.unit,
                                 local_name=p.name, quantity=10+((index+p.id)%23)) for p in products]
        session.add_all(balances)
        session.flush()
        rows = []
        for product, balance in zip(products, balances):
            rng = Random(alias+product.sku)
            strength = 12 - (area_index*5 + (product.supplier_id-10003)*7) % 12
            sales = [rng.randint(1, strength+slot+1) if rng.random()<0.78 else 0 for _ in range(90)]
            for day, change in [(90, sum(sales)+balance.quantity), *enumerate(-v for v in sales)]:
                if change:
                    rows.append(dict(item_id=balance.item_id, actor_id=shop.id, actor_name=shop.name,
                                     movement_type="sale" if change<0 else "purchase_received",
                                     quantity_change=change, recorded_at=now-timedelta(days=day)))
        if rows:
            session.execute(insert(StockMovement), rows)

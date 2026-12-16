from datetime import datetime, timedelta, timezone
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.core import Business, Product
from app.models.inventory import StockBalance, StockMovement
from app.services.inventory import movement
from test_workflows import login


def _seed_stock_movement(db, retailer_id, sku_id, kind, qty_change, recorded_at=None):
    balance = db.scalar(
        select(StockBalance).filter_by(store_id=str(retailer_id), sku_id=str(sku_id))
    )
    if balance is None:
        balance = StockBalance(store_id=str(retailer_id), sku_id=str(sku_id), quantity=100)
        db.add(balance)
        db.flush()
    elif balance.quantity + qty_change < 0:
        balance.quantity = abs(qty_change) + 10
        db.flush()
    entry = movement(db, balance, qty_change, kind)
    if recorded_at is not None:
        entry.recorded_at = recorded_at
        db.flush()
    return entry


def test_heatmap_aggregates_only_negative_sales_and_unknown_fallback(demo):
    client, engine, _ = demo
    # Count only the sales explicitly arranged in this isolated test schema.
    with engine.begin() as conn:
        conn.execute(StockMovement.__table__.delete().where(StockMovement.movement_type=="sale"))
    supplier_a = login(demo, "supplier-a")
    supplier_b = login(demo, "supplier-b")
    retailer_a = login(demo, "retailer-a")

    with Session(engine) as db, db.begin():
        ra = db.scalar(select(Business).where(Business.email == "retailer-a@demo.lenden.invalid"))
        rb = db.scalar(select(Business).where(Business.email == "retailer-b@demo.lenden.invalid"))
        lime = db.scalar(select(Product).where(Product.sku == "DEMO-LIME"))
        orange = db.scalar(select(Product).where(Product.sku == "DEMO-ORANGE"))
        rice = db.scalar(select(Product).where(Product.sku == "DEMO-RICE"))

        # Retailer A has NULL area -> Unknown; Retailer B has whitespace area -> Unknown.
        ra.area = None
        rb.area = "   "

        now = datetime.now(timezone(timedelta(hours=6)))
        yesterday = now - timedelta(days=1)
        old = now - timedelta(days=15)

        # Eligible negative sale movements for supplier-a across two shops in Unknown.
        _seed_stock_movement(db, ra.id, lime.id, "sale", -7, now)
        _seed_stock_movement(db, rb.id, lime.id, "sale", -5, yesterday)
        _seed_stock_movement(db, rb.id, orange.id, "sale", -3, old)

        # Non-sale movements, external SKU, and supplier-b sales must be ignored for supplier-a.
        _seed_stock_movement(db, ra.id, lime.id, "damaged", -9, now)
        _seed_stock_movement(db, ra.id, lime.id, "return_handover", -4, now)
        _seed_stock_movement(db, ra.id, lime.id, "purchase_received", 20, now)
        _seed_stock_movement(db, ra.id, lime.id, "replacement_received", 6, now)
        _seed_stock_movement(db, ra.id, "EXTERNAL-SOAP-1", "sale", -50, now)
        _seed_stock_movement(db, ra.id, rice.id, "sale", -11, now)
        _seed_stock_movement(db, rb.id, rice.id, "sale", -4, now)

    # Role scoping: retailers cannot access supplier heatmap endpoints.
    assert client.get("/supplier/analytics/heatmap", headers=retailer_a).status_code == 403
    assert client.get("/supplier/analytics/heatmap", headers=supplier_a, params={
        "start_date": now.date().isoformat(),
        "end_date": (now - timedelta(days=2)).date().isoformat(),
    }).status_code == 422

    res = client.get("/supplier/analytics/heatmap", headers=supplier_a)
    assert res.status_code == 200, res.text
    body = res.json()
    assert len(body["areas"]) == 1
    unknown = body["areas"][0]
    assert unknown["area"] == "Unknown"
    assert unknown["suppressed"] is False
    assert unknown["distinct_shop_count"] == 2
    assert unknown["total_units_sold"] == 15
    assert unknown["movement_count"] == 3
    assert unknown["intensity"] == 1.0

    # Product drill-down includes DEMO-LIME (2 shops) and suppresses DEMO-ORANGE (only 1 shop).
    prod_res = client.get("/supplier/analytics/heatmap/Unknown/products", headers=supplier_a)
    assert prod_res.status_code == 200, prod_res.text
    assert prod_res.json()["suppressed"] is False
    assert [(p["sku"], p["total_units_sold"], p["distinct_shop_count"]) for p in prod_res.json()["products"]] == [
        ("DEMO-LIME", 12, 2)
    ]

    # Date filter excludes the 15-day-old movement.
    recent = client.get("/supplier/analytics/heatmap", headers=supplier_a, params={
        "start_date": yesterday.date().isoformat(),
        "end_date": now.date().isoformat(),
    })
    assert recent.status_code == 200
    assert recent.json()["areas"][0]["total_units_sold"] == 12

    # Supplier B sees only rice sales (11 + 4 = 15).
    sb_res = client.get("/supplier/analytics/heatmap", headers=supplier_b)
    assert sb_res.status_code == 200
    assert sb_res.json()["areas"][0]["total_units_sold"] == 15


def test_single_shop_area_suppression_and_multi_shop_unlock(demo):
    client, engine, password = demo
    with engine.begin() as conn:
        conn.execute(StockMovement.__table__.delete().where(StockMovement.movement_type=="sale"))
    supplier_a = login(demo, "supplier-a")

    with Session(engine) as db, db.begin():
        ra = db.scalar(select(Business).where(Business.email == "retailer-a@demo.lenden.invalid"))
        rb = db.scalar(select(Business).where(Business.email == "retailer-b@demo.lenden.invalid"))
        lime = db.scalar(select(Product).where(Product.sku == "DEMO-LIME"))
        orange = db.scalar(select(Product).where(Product.sku == "DEMO-ORANGE"))
        ra.area = "Mirpur"
        rb.area = "Uttara"
        _seed_stock_movement(db, ra.id, lime.id, "sale", -8)
        _seed_stock_movement(db, rb.id, orange.id, "sale", -6)

    suppressed = client.get("/supplier/analytics/heatmap", headers=supplier_a)
    assert suppressed.status_code == 200
    buckets = {b["area"]: b for b in suppressed.json()["areas"]}
    for area_name in ("Mirpur", "Uttara"):
        assert buckets[area_name]["suppressed"] is True
        assert buckets[area_name]["total_units_sold"] is None
        assert buckets[area_name]["movement_count"] is None
        assert buckets[area_name]["distinct_shop_count"] is None
        assert buckets[area_name]["intensity"] is None

    drill = client.get("/supplier/analytics/heatmap/Mirpur/products", headers=supplier_a)
    assert drill.status_code == 200
    assert drill.json()["suppressed"] is True
    assert drill.json()["products"] == []
    assert client.get("/supplier/analytics/heatmap/%20%20/products", headers=supplier_a).status_code == 422

    # Add a second verified retailer in Mirpur selling DEMO-LIME -> unlocks Mirpur, keeps Uttara suppressed.
    with Session(engine) as db, db.begin():
        rc = Business(
            name="Mirpur Second Shop",
            email="retailer-c@demo.lenden.invalid",
            password_hash="x",
            role="retailer",
            verified=True,
            verification_status="approved",
            area="Mirpur",
        )
        db.add(rc)
        db.flush()
        lime = db.scalar(select(Product).where(Product.sku == "DEMO-LIME"))
        _seed_stock_movement(db, rc.id, lime.id, "sale", -4)

    unlocked = client.get("/supplier/analytics/heatmap", headers=supplier_a)
    assert unlocked.status_code == 200
    buckets = {b["area"]: b for b in unlocked.json()["areas"]}
    assert buckets["Mirpur"]["suppressed"] is False
    assert buckets["Mirpur"]["distinct_shop_count"] == 2
    assert buckets["Mirpur"]["total_units_sold"] == 12
    assert buckets["Mirpur"]["intensity"] == 1.0
    assert buckets["Uttara"]["suppressed"] is True


def test_explicit_shop_to_supplier_opt_in_and_revocation(demo):
    client, engine, _ = demo
    # Count only the sales explicitly arranged in this isolated test schema.
    with engine.begin() as conn:
        conn.execute(StockMovement.__table__.delete().where(StockMovement.movement_type=="sale"))
    retailer_a = login(demo, "retailer-a")
    supplier_a = login(demo, "supplier-a")
    supplier_b = login(demo, "supplier-b")

    with Session(engine) as db, db.begin():
        ra = db.scalar(select(Business).where(Business.email == "retailer-a@demo.lenden.invalid"))
        rb = db.scalar(select(Business).where(Business.email == "retailer-b@demo.lenden.invalid"))
        sa = db.scalar(select(Business).where(Business.email == "supplier-a@demo.lenden.invalid"))
        sb = db.scalar(select(Business).where(Business.email == "supplier-b@demo.lenden.invalid"))
        lime = db.scalar(select(Product).where(Product.sku == "DEMO-LIME"))
        rice = db.scalar(select(Product).where(Product.sku == "DEMO-RICE"))
        ra.area = "Dhanmondi"
        _seed_stock_movement(db, ra.id, lime.id, "sale", -9)
        _seed_stock_movement(db, ra.id, rice.id, "sale", -5)
        ra_id, rb_id, sa_id, sb_id = ra.id, rb.id, sa.id, sb.id

    # Default denied: no shops visible, direct detail returns 403.
    assert client.get("/supplier/analytics/shops", headers=supplier_a).json() == []
    assert client.get(f"/supplier/analytics/shops/{ra_id}", headers=supplier_a).status_code == 403
    assert client.get("/retailer/analytics/permissions", headers=supplier_a).status_code == 403

    # Cannot grant to a retailer account or non-existent supplier.
    assert client.put(
        f"/retailer/analytics/permissions/{rb_id}",
        headers=retailer_a,
        json={"granted": True},
    ).status_code == 404

    # Retailer A explicitly opts in for Supplier A.
    grant = client.put(
        f"/retailer/analytics/permissions/{sa_id}",
        headers=retailer_a,
        json={"granted": True},
    )
    assert grant.status_code == 200, grant.text
    assert grant.json()["granted"] is True
    assert grant.json()["granted_at"] is not None

    # Supplier A sees Retailer A (and only Supplier A's products). Supplier B remains blocked.
    shops_a = client.get("/supplier/analytics/shops", headers=supplier_a)
    assert shops_a.status_code == 200
    assert len(shops_a.json()) == 1
    assert shops_a.json()[0]["retailer_id"] == ra_id
    assert shops_a.json()[0]["total_units_sold"] == 9

    detail_a = client.get(f"/supplier/analytics/shops/{ra_id}", headers=supplier_a)
    assert detail_a.status_code == 200
    assert detail_a.json()["total_units_sold"] == 9
    assert [p["sku"] for p in detail_a.json()["products"]] == ["DEMO-LIME"]

    assert client.get("/supplier/analytics/shops", headers=supplier_b).json() == []
    assert client.get(f"/supplier/analytics/shops/{ra_id}", headers=supplier_b).status_code == 403

    # Retailer B grants access to Supplier A even with 0 sales -> appears with 0 units.
    retailer_b = login(demo, "retailer-b")
    assert client.put(
        f"/retailer/analytics/permissions/{sa_id}",
        headers=retailer_b,
        json={"granted": True},
    ).status_code == 200
    shops_a_two = client.get("/supplier/analytics/shops", headers=supplier_a).json()
    assert {s["retailer_id"]: s["total_units_sold"] for s in shops_a_two} == {ra_id: 9, rb_id: 0}

    # Immediate revocation blocks Supplier A.
    revoke = client.put(
        f"/retailer/analytics/permissions/{sa_id}",
        headers=retailer_a,
        json={"granted": False},
    )
    assert revoke.status_code == 200
    assert revoke.json()["granted"] is False
    assert revoke.json()["revoked_at"] is not None
    assert client.get(f"/supplier/analytics/shops/{ra_id}", headers=supplier_a).status_code == 403
    assert [s["retailer_id"] for s in client.get("/supplier/analytics/shops", headers=supplier_a).json()] == [rb_id]


def test_neighbourhood_centres_and_dhaka_midnight(demo):
    from app.services.neighbourhoods import canonical

    client, engine, _ = demo
    assert canonical("Bonani, Dhaka") == "Banani"
    assert canonical("Puran Dhaka") == "Old Dhaka"
    centres = client.get("/locations/neighbourhoods").json()
    assert len(centres) == 12
    with Session(engine) as db, db.begin():
        product = db.scalar(select(Product).where(Product.sku == "DEMO-LIME"))
        for alias in ("retailer-a", "retailer-b"):
            shop = db.scalar(select(Business).filter_by(email=alias+"@demo.lenden.invalid"))
            shop.area = "Banani"
            for hour in (17, 18):
                _seed_stock_movement(db, shop.id, product.id, "sale", -1,
                                     datetime(2020, 1, 1, hour, tzinfo=timezone.utc))
    res = client.get("/supplier/analytics/heatmap", headers=login(demo, "supplier-a"),
                     params={"start_date": "2020-01-02", "end_date": "2020-01-02"})
    area, = res.json()["areas"]
    assert area["centre"] == centres["Banani"]
    assert area["total_units_sold"] == 2
    assert area["previous_units"] == 2
    assert area["daily"] == {"2020-01-02": 2}

from datetime import date, datetime, time, timedelta, timezone

from fastapi import HTTPException
from sqlalchemy import Date, String, and_, cast, func, select

from app.services.neighbourhoods import CENTRES, canonical
from zoneinfo import ZoneInfo
from app.models.analytics import ShopAnalyticsPermission
from app.models.core import Business, Product
from app.models.inventory import StockBalance, StockMovement
from app.views.analytics import (
    AnalyticsPermissionView,
    AreaDemandBucket,
    AreaProductDemand,
    AreaProductsResponse,
    HeatmapResponse,
    PermittedShopDetail,
    PermittedShopSummary,
    ShopProductSale,
)

DHAKA = ZoneInfo("Asia/Dhaka")
MIN_SHOPS_PER_AREA = 2
UNKNOWN_AREA = "Unknown"
SUPPRESSION_REASON = "Suppressed: fewer than 2 reporting shops in area."


def area_expression():
    return func.coalesce(func.nullif(func.btrim(Business.area), ""), UNKNOWN_AREA)


def date_bounds(start_date: date | None, end_date: date | None):
    if start_date is not None and end_date is not None and start_date > end_date:
        raise HTTPException(422, "start_date must be on or before end_date.")
    start = datetime.combine(start_date, time.min, tzinfo=DHAKA) if start_date else None
    end = (
        datetime.combine(end_date, time.min, tzinfo=DHAKA) + timedelta(days=1)
        if end_date
        else None
    )
    return start, end


def sales_query(supplier, *columns):
    """Negative sale movements of this supplier's products in retailer shops."""
    return (
        select(*columns)
        .select_from(StockMovement)
        .join(StockBalance, StockMovement.item_id == StockBalance.item_id)
        .join(
            Business,
            and_(cast(Business.id, String) == StockBalance.store_id, Business.role == "retailer"),
        )
        .join(Product, cast(Product.id, String) == StockBalance.sku_id)
        .where(
            StockMovement.movement_type == "sale",
            StockMovement.quantity_change < 0,
            Product.supplier_id == supplier.id,
        )
    )


def apply_filters(query, bounds, product_id, brand_id, category):
    start, end = bounds
    if start is not None:
        query = query.where(StockMovement.recorded_at >= start)
    if end is not None:
        query = query.where(StockMovement.recorded_at < end)
    if product_id is not None:
        query = query.where(Product.id == product_id)
    if brand_id is not None:
        query = query.where(Product.brand_id == brand_id)
    if category:
        query = query.where(func.lower(Product.category) == category.strip().lower())
    return query


def units_sold():
    return func.sum(-StockMovement.quantity_change)


def movement_count():
    return func.count(StockMovement.movement_id)


def shop_count():
    return func.count(func.distinct(Business.id))


def heatmap(session, supplier, start_date=None, end_date=None, product_id=None, brand_id=None, category=None):
    bounds = date_bounds(start_date, end_date)
    area = area_expression()
    shops = shop_count()
    units = units_sold()
    query = sales_query(supplier, area.label("area"), units.label("units"),
                        movement_count().label("movements"), shops.label("shops"))
    query = apply_filters(query, bounds, product_id, brand_id, category)
    rows = session.execute(query.group_by(area).order_by(area)).all()

    visible_max = max(
        (int(row.units or 0) for row in rows if int(row.shops or 0) >= MIN_SHOPS_PER_AREA),
        default=0,
    )
    previous = {}
    series = {}
    start, end = bounds
    if start and end and end-start <= timedelta(days=366) and start.year > 1:
        # Reapply disclosure limits separately to the comparison and each day.
        prior = sales_query(
            supplier, area, units)
        prior = apply_filters(prior, (start-(end-start), start), product_id, brand_id, category)
        previous = dict(session.execute(prior.group_by(area).having(shops >= MIN_SHOPS_PER_AREA)).all())
        day = cast(func.timezone("Asia/Dhaka", StockMovement.recorded_at), Date)
        daily = sales_query(supplier, area, day, units)
        daily = apply_filters(daily, bounds, product_id, brand_id, category)
        for key, when, qty in session.execute(daily.group_by(area, day).having(shops >= MIN_SHOPS_PER_AREA)):
            series.setdefault(key, {})[when] = int(qty)
    buckets = []
    for row in rows:
        shops_in_area = int(row.shops or 0)
        if shops_in_area < MIN_SHOPS_PER_AREA:
            buckets.append(
                AreaDemandBucket(
                    area=row.area,
                    suppressed=True,
                    suppression_reason=SUPPRESSION_REASON,
                )
            )
            continue
        total = int(row.units or 0)
        buckets.append(
            AreaDemandBucket(
                area=row.area,
                suppressed=False,
                centre=CENTRES.get(canonical(row.area)),
                previous_units=previous.get(row.area),
                daily=series.get(row.area, {}),
                distinct_shop_count=shops_in_area,
                total_units_sold=total,
                movement_count=int(row.movements or 0),
                intensity=round(total / visible_max, 4) if visible_max else 0.0,
            )
        )
    buckets.sort(key=lambda bucket: (bucket.suppressed, -(bucket.total_units_sold or 0), bucket.area))
    return HeatmapResponse(
        supplier_id=supplier.id,
        min_shops_threshold=MIN_SHOPS_PER_AREA,
        start_date=start_date,
        end_date=end_date,
        areas=buckets,
    )


def area_products(session, supplier, area, start_date=None, end_date=None,
                  product_id=None, brand_id=None, category=None):
    area = area.strip()
    if not area:
        raise HTTPException(422, "Area name must not be blank.")
    bounds = date_bounds(start_date, end_date)
    area_expr = area_expression()
    shops = shop_count()
    shop_total = sales_query(supplier, shops.label("shops")).where(area_expr == area)
    shop_total = apply_filters(shop_total, bounds, product_id, brand_id, category)
    distinct_shops = int(session.scalar(shop_total) or 0)
    if distinct_shops < MIN_SHOPS_PER_AREA:
        return AreaProductsResponse(
            area=area,
            suppressed=True,
            suppression_reason=SUPPRESSION_REASON,
            products=[],
        )

    units = units_sold()
    query = sales_query(
        supplier,
        Product.id,
        Product.sku,
        Product.name,
        Product.category,
        shops.label("shops"),
        units.label("units"),
        movement_count().label("movements"),
    ).where(area_expr == area)
    query = apply_filters(query, bounds, product_id, brand_id, category)
    rows = session.execute(
        query.group_by(Product.id, Product.sku, Product.name, Product.category)
        .order_by(units.desc(), Product.name)
    ).all()
    products = [
        AreaProductDemand(
            product_id=row.id,
            sku=row.sku,
            product_name=row.name,
            category=row.category,
            distinct_shop_count=int(row.shops or 0),
            total_units_sold=int(row.units or 0),
            movement_count=int(row.movements or 0),
        )
        for row in rows
        if int(row.shops or 0) >= MIN_SHOPS_PER_AREA
    ]
    return AreaProductsResponse(area=area, suppressed=False, products=products)


def list_permissions(session, retailer):
    rows = session.execute(
        select(ShopAnalyticsPermission, Business.name)
        .join(Business, Business.id == ShopAnalyticsPermission.supplier_id)
        .where(ShopAnalyticsPermission.retailer_id == retailer.id)
        .order_by(Business.name, ShopAnalyticsPermission.id)
    ).all()
    return [
        AnalyticsPermissionView(
            retailer_id=permission.retailer_id,
            supplier_id=permission.supplier_id,
            supplier_name=name,
            granted=permission.granted,
            granted_at=permission.granted_at,
            revoked_at=permission.revoked_at,
            updated_at=permission.updated_at,
        )
        for permission, name in rows
    ]


def permission_view(permission, supplier_name):
    return AnalyticsPermissionView(
        retailer_id=permission.retailer_id,
        supplier_id=permission.supplier_id,
        supplier_name=supplier_name,
        granted=permission.granted,
        granted_at=permission.granted_at,
        revoked_at=permission.revoked_at,
        updated_at=permission.updated_at,
    )


def set_permission(session, retailer, supplier_id, granted):
    target = session.scalar(
        select(Business).where(
            Business.id == supplier_id,
            Business.role == "supplier",
            Business.verified.is_(True),
        )
    )
    if target is None:
        raise HTTPException(404, "Supplier not found.")
    now = datetime.now(timezone.utc)
    permission = session.scalar(
        select(ShopAnalyticsPermission)
        .filter_by(retailer_id=retailer.id, supplier_id=supplier_id)
        .with_for_update()
    )
    if permission is None:
        permission = ShopAnalyticsPermission(
            retailer_id=retailer.id,
            supplier_id=supplier_id,
            granted=False,
            granted_by_id=retailer.id,
        )
        session.add(permission)
        session.flush()
    if granted:
        if not permission.granted or permission.granted_at is None:
            permission.granted_at = now
        permission.granted = True
        permission.revoked_at = None
        permission.granted_by_id = retailer.id
    else:
        permission.granted = False
        permission.revoked_at = now
    session.commit()
    session.refresh(permission)
    return permission_view(permission, target.name)


def permitted_shops(session, supplier):
    area = area_expression()
    units = units_sold()
    sales_by_shop = (
        sales_query(
            supplier,
            Business.id.label("retailer_id"),
            units.label("units"),
            movement_count().label("movements"),
        )
        .group_by(Business.id)
        .subquery()
    )
    query = (
        select(
            Business.id,
            Business.name,
            area.label("area"),
            ShopAnalyticsPermission.granted_at,
            func.coalesce(sales_by_shop.c.units, 0).label("units"),
            func.coalesce(sales_by_shop.c.movements, 0).label("movements"),
        )
        .select_from(ShopAnalyticsPermission)
        .join(
            Business,
            and_(Business.id == ShopAnalyticsPermission.retailer_id, Business.role == "retailer"),
        )
        .outerjoin(sales_by_shop, sales_by_shop.c.retailer_id == Business.id)
        .where(
            ShopAnalyticsPermission.supplier_id == supplier.id,
            ShopAnalyticsPermission.granted.is_(True),
            ShopAnalyticsPermission.granted_at.is_not(None),
        )
        .order_by(func.coalesce(sales_by_shop.c.units, 0).desc(), Business.name)
    )
    rows = session.execute(query).all()
    return [
        PermittedShopSummary(
            retailer_id=row.id,
            retailer_name=row.name,
            area=row.area,
            granted_at=row.granted_at,
            total_units_sold=int(row.units or 0),
            movement_count=int(row.movements or 0),
        )
        for row in rows
    ]


def permitted_shop_detail(session, supplier, retailer_id):
    retailer = session.scalar(
        select(Business).where(Business.id == retailer_id, Business.role == "retailer")
    )
    if retailer is None:
        raise HTTPException(404, "Retailer not found.")
    permission = session.scalar(
        select(ShopAnalyticsPermission).where(
            ShopAnalyticsPermission.retailer_id == retailer_id,
            ShopAnalyticsPermission.supplier_id == supplier.id,
            ShopAnalyticsPermission.granted.is_(True),
        )
    )
    if permission is None:
        raise HTTPException(403, "Shop has not granted analytics access to this supplier.")
    units = units_sold()
    query = (
        sales_query(
            supplier,
            Product.id,
            Product.sku,
            Product.name,
            units.label("units"),
            movement_count().label("movements"),
        )
        .where(Business.id == retailer_id)
        .group_by(Product.id, Product.sku, Product.name)
        .order_by(units.desc(), Product.name)
    )
    rows = session.execute(query).all()
    products = [
        ShopProductSale(
            product_id=row.id,
            sku=row.sku,
            product_name=row.name,
            units_sold=int(row.units or 0),
            movement_count=int(row.movements or 0),
        )
        for row in rows
    ]
    return PermittedShopDetail(
        retailer_id=retailer.id,
        retailer_name=retailer.name,
        area=(retailer.area or "").strip() or UNKNOWN_AREA,
        granted_at=permission.granted_at,
        total_units_sold=sum(product.units_sold for product in products),
        products=products,
    )

"""Shared stock thresholds for the inventory view and scheduled notices."""
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from math import ceil

from sqlalchemy import String, cast, func, select
from sqlalchemy.orm import aliased

from app.core.environment import registration_mode
from app.models.core import Business, Product
from app.models.inventory import StockBalance, StockMovement
from app.services.catalogue import visible_products


def sales_window(now):
    cutoff = (now - timedelta(days=29)).replace(hour=0, minute=0, second=0, microsecond=0)
    sales = select(StockMovement.item_id,
                   func.sum(-StockMovement.quantity_change).label("units")).where(
        StockMovement.movement_type == "sale", StockMovement.recorded_at.between(cutoff, now)
    ).group_by(StockMovement.item_id).subquery()
    first = select(StockMovement.item_id, func.min(StockMovement.recorded_at).label("started")
                   ).group_by(StockMovement.item_id).subquery()
    return sales, first


def observation_days(now, started):
    if not started:
        return 1
    return max(1, min(30, (now.date() - started.astimezone(timezone.utc).date()).days + 1))


def restock_candidates(session, retailer=None):
    now = datetime.now(timezone.utc)
    sales, first = sales_window(now)
    query = (visible_products().add_columns(StockBalance, sales.c.units, first.c.started)
        .join(StockBalance, cast(Product.id, String) == StockBalance.sku_id)
        .outerjoin(sales, sales.c.item_id == StockBalance.item_id)
        .outerjoin(first, first.c.item_id == StockBalance.item_id)
    )
    if retailer is not None:
        query = query.where(StockBalance.store_id == str(retailer.id))
    else:
        shop = aliased(Business)
        query = query.join(shop, cast(shop.id, String) == StockBalance.store_id).where(
            shop.verified, ~shop.suspended, shop.role == "retailer", shop.registration_mode == registration_mode()
        )
    for product, balance, sold, started in session.execute(query):
        days = observation_days(now, started)
        rate = Decimal(sold or 0) / days
        scale = 1 if balance.unit == "piece" else 1000
        if balance.quantity > Decimal(ceil(rate * product.lead_time_days * scale)) / scale:
            continue
        gap = Decimal(ceil(rate * (product.lead_time_days + 7) * scale)) / scale - balance.quantity
        desired = max(product.minimum_packs, ceil(Decimal(gap) / product.units_per_pack)) if sold else 0
        coverage = Decimal(balance.quantity) / rate if rate else Decimal("Infinity")
        yield coverage, product.id, product, balance, sold or 0, days, desired


def local_restock(session, retailer=None):
    # There is no minimum pack size or supplier lead time for outside purchases.
    now = datetime.now(timezone.utc)
    sales, first = sales_window(now)
    query = (select(StockBalance, sales.c.units, first.c.started)
             .join(Business, cast(Business.id, String) == StockBalance.store_id)
             .join(sales, sales.c.item_id == StockBalance.item_id)
             .join(first, first.c.item_id == StockBalance.item_id)
             .where(StockBalance.sku_id.like("local-%"), Business.verified, ~Business.suspended,
                    Business.role == "retailer", Business.registration_mode == registration_mode()))
    if retailer is not None:
        query = query.where(Business.id == retailer.id)
    for balance, sold, started in session.execute(query):
        days = observation_days(now, started)
        scale = 1 if balance.unit == "piece" else 1000
        gap = Decimal(ceil(Decimal(sold) * 7 * scale / days)) / scale - balance.quantity
        if gap > 0:
            yield balance, dict(local=True, item_id=balance.item_id, product_id=None, unit=balance.unit,
                                stock_units=balance.quantity, sales_units=sold, observation_days=days,
                                suggested_units=gap, suggested_packs=0)

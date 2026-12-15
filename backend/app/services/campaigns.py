from datetime import datetime, timezone

from fastapi import HTTPException
from sqlalchemy import func, select, union_all

from app.models.core import Offer, Order, OrderItem, Product, Replacement
from app.services.analytics import (
    MIN_SHOPS_PER_AREA, apply_filters, area_expression, sales_query, shop_count, units_sold,
)


def campaign_report(session, supplier, offer_id):
    offer = session.scalar(select(Offer).join(Product, Product.id == Offer.product_id).where(
        Offer.id == offer_id, Product.supplier_id == supplier.id))
    if not offer:
        raise HTTPException(404, "Promotion not found.")
    now = datetime.now(timezone.utc)
    start = offer.starts_at
    end = min(now, offer.expires_at)
    if not start or end <= start:
        return {"status": "scheduled" if start else "unknown_start"}

    # Match the original promotion identifier, never a reusable display code.
    valid = (Order.supplier_id == supplier.id, Order.status.notin_(("cancelled", "rejected")))
    ordered = select(Order.retailer_id, OrderItem.quantity.label("packs")).join(
        OrderItem, Order.id == OrderItem.order_id).where(*valid, OrderItem.campaign_id == offer.id)
    replacements = select(Order.retailer_id, Replacement.quantity).join(
        OrderItem, Order.id == OrderItem.order_id).join(
        Replacement, Replacement.item_id == OrderItem.id).where(
            *valid, Replacement.campaign_id == offer.id, Replacement.status == "approved")
    lines = union_all(ordered, replacements).subquery()
    shops, packs = session.execute(select(func.count(lines.c.retailer_id.distinct()),
                                          func.sum(lines.c.packs))).one()

    def retail(begin, finish):
        area = area_expression()
        query = sales_query(supplier, area, units_sold())
        if offer.target_areas:
            query = query.where(area.in_(offer.target_areas))
        query = apply_filters(query, (begin, finish), offer.product_id, None, None)
        return dict(session.execute(query.group_by(area).having(shop_count() >= MIN_SHOPS_PER_AREA)).all())

    before = retail(start-(end-start), start)
    during = retail(start, end)
    matched = sorted(before.keys() & during.keys())
    return dict(status="ended" if now >= offer.expires_at else "active",
                start=start, end=end, previous_start=start-(end-start),
                participating_shops=shops, packs_ordered=int(packs or 0),
                matched_areas=matched,
                units_before=sum(int(before[a]) for a in matched) if matched else None,
                units_during=sum(int(during[a]) for a in matched) if matched else None)

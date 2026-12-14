from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
from typing import Annotated

from fastapi import Path, Query
from sqlalchemy import select
from sqlalchemy.orm import joinedload, selectinload

from app.models.core import Brand, Business, Product
from app.core.environment import registration_mode
from app.views.common import OfferView, ProductView

PathID = Annotated[int, Path(gt=0, le=2_147_483_647)]
PageNumber = Annotated[int, Query(ge=1, le=1_000_000)]
PageSize = Annotated[int, Query(ge=1, le=100)]
PriceFilter = Annotated[Decimal, Query(ge=0, max_digits=16, decimal_places=2)]
PRODUCT_DETAILS = (
    joinedload(Product.supplier),
    joinedload(Product.brand),
    selectinload(Product.offers),
)


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def visible_products():
    return select(Product).join(Product.supplier).join(Product.brand).where(
        Product.active.is_(True),
        Business.verified.is_(True),
        Business.registration_mode == registration_mode(),
        Business.role == "supplier",
        Brand.verified.is_(True),
    )


def active_offers(product, now):
    return [offer for offer in product.offers if offer.expires_at > now]


def price_snapshot(product, quantity, now):
    eligible = [offer for offer in active_offers(product, now) if quantity >= offer.minimum_packs]
    # Choose the biggest discount. Use the first created offer to break ties.
    offer = max(eligible, key=lambda item: (item.percent_off, -item.id), default=None)
    unit_price = product.price_per_pack
    if offer:
        unit_price *= (100 - offer.percent_off) / 100
    return {
        "product_name": product.name,
        "pack_label": product.pack_label,
        "list_price": product.price_per_pack,
        "unit_price": unit_price.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP),
        "offer_code": offer.code if offer else None,
        "offer_label": offer.label if offer else None,
        "offer_percent": offer.percent_off if offer else None,
    }


def product_view(product, now, reputation=None):
    return ProductView(
        supplier_reputation=reputation,
        id=product.id,
        name_bn=product.name_bn,
        image_path=product.image_path,
        sku=product.sku,
        name=product.name,
        category=product.category,
        supplier_id=product.supplier_id,
        supplier=product.supplier.name,
        brand_id=product.brand_id,
        brand=product.brand.name,
        pack_label=product.pack_label,
        units_per_pack=product.units_per_pack,
        price_per_pack=product.price_per_pack,
        available_packs=product.available_packs,
        minimum_packs=product.minimum_packs,
        lead_time_days=product.lead_time_days,
        service_area=product.service_area,
        offers=[OfferView.model_validate(offer) for offer in active_offers(product, now)],
    )

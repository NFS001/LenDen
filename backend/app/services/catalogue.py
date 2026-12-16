from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
from typing import Annotated

from fastapi import Path, Query
from sqlalchemy import select
from sqlalchemy.orm import joinedload, selectinload

from app.models.core import Brand, Business, Product
from app.services.neighbourhoods import canonical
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
        Business.verified.is_(True), Business.suspended.is_(False),
        Business.registration_mode == registration_mode(),
        Business.role == "supplier",
        Brand.verified.is_(True),
    )


def active_offers(product, now, area):
    neighbourhood = canonical(area)
    return [offer for offer in product.offers if offer.expires_at > now and (offer.fixed_price is None or offer.fixed_price < product.price_per_pack)
            and (offer.starts_at is None or offer.starts_at <= now)
            and (not offer.target_areas or neighbourhood in offer.target_areas)]


def price_snapshot(product, quantity, now, area):
    eligible = [offer for offer in active_offers(product, now, area) if quantity >= offer.minimum_packs]
    def price(item):
        if item.fixed_price is not None:
            return item.fixed_price
        return product.price_per_pack * (100-item.percent_off)/100
    offer=min(eligible,key=lambda item:(price(item),item.id),default=None)
    unit_price=price(offer) if offer else product.price_per_pack
    return {
        "product_name": product.name,
        "pack_label": product.pack_label,
        "list_price": product.price_per_pack,
        "unit_price": unit_price.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP),
        "campaign_id": offer.id if offer else None,
        "offer_code": offer.code if offer else None,
        "offer_label": offer.label if offer else None,
        "offer_percent": ((100*(1-unit_price/product.price_per_pack)).quantize(Decimal(".01"),rounding=ROUND_HALF_UP)
                          if offer and offer.fixed_price is not None else offer.percent_off if offer else None),
    }


def product_view(product, now, reputation, area):
    return ProductView(
        credit_days=product.supplier.credit_days, advance_percent=product.supplier.advance_percent,
        supplier_reputation=reputation,
        id=product.id,
        name_bn=product.name_bn,
        image_path=product.image_path,
        retail_price=product.retail_price, selling_label=product.selling_label,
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
        offers=[OfferView.model_validate(offer) for offer in active_offers(product, now, area)],
    )

from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
from typing import Annotated

from fastapi import APIRouter, HTTPException, Path, Query
from sqlalchemy import func, or_, select
from sqlalchemy.orm import joinedload, selectinload

from app.auth import Database, Retailer
from app.models import Brand, Business, Product
from app.schemas import OfferView, ProductPage, ProductView

router = APIRouter(prefix="/catalogue", tags=["Catalogue"])
PathID = Annotated[int, Path(gt=0, le=2_147_483_647)]
PageNumber = Annotated[int, Query(ge=1, le=1_000_000)]
PageSize = Annotated[int, Query(ge=1, le=100)]
PriceFilter = Annotated[Decimal, Query(ge=0, max_digits=16, decimal_places=2)]
PRODUCT_DETAILS = (
    joinedload(Product.supplier), joinedload(Product.brand), selectinload(Product.offers),
)


def visible_products():
    return select(Product).join(Product.supplier).join(Product.brand).where(
        Product.active.is_(True), Business.verified.is_(True), Business.role == "supplier",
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
        "product_name": product.name, "pack_label": product.pack_label,
        "list_price": product.price_per_pack,
        "unit_price": unit_price.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP),
        "offer_code": offer.code if offer else None,
        "offer_label": offer.label if offer else None,
        "offer_percent": offer.percent_off if offer else None,
    }


def product_view(product, now):
    return ProductView(
        id=product.id, sku=product.sku, name=product.name, category=product.category,
        supplier_id=product.supplier_id, supplier=product.supplier.name,
        brand_id=product.brand_id, brand=product.brand.name, pack_label=product.pack_label,
        units_per_pack=product.units_per_pack, price_per_pack=product.price_per_pack,
        available_packs=product.available_packs, minimum_packs=product.minimum_packs,
        lead_time_days=product.lead_time_days, service_area=product.service_area,
        offers=[OfferView.model_validate(offer) for offer in active_offers(product, now)],
    )


@router.get("/products", response_model=ProductPage)
def list_products(
    session: Database, retailer: Retailer,
    search: Annotated[str | None, Query(max_length=100)] = None,
    category: Annotated[str | None, Query(max_length=80)] = None,
    brand_id: Annotated[int | None, Query(gt=0, le=2_147_483_647)] = None,
    supplier_id: Annotated[int | None, Query(gt=0, le=2_147_483_647)] = None,
    available: bool | None = None,
    min_price: PriceFilter | None = None, max_price: PriceFilter | None = None,
    page: PageNumber = 1, page_size: PageSize = 20,
):
    query = visible_products()
    if search and search.strip():
        term = search.strip()
        query = query.where(or_(
            Product.name.icontains(term, autoescape=True),
            Product.sku.icontains(term, autoescape=True),
            Brand.name.icontains(term, autoescape=True),
        ))
    if category:
        query = query.where(func.lower(Product.category) == category.strip().lower())
    if brand_id is not None:
        query = query.where(Product.brand_id == brand_id)
    if supplier_id is not None:
        query = query.where(Product.supplier_id == supplier_id)
    if available is not None:
        orderable = Product.available_packs >= Product.minimum_packs
        query = query.where(orderable if available else ~orderable)
    if min_price is not None and max_price is not None and min_price > max_price:
        raise HTTPException(422, "min_price must be at most max_price.")
    if min_price is not None:
        query = query.where(Product.price_per_pack >= min_price)
    if max_price is not None:
        query = query.where(Product.price_per_pack <= max_price)
    total = session.scalar(select(func.count()).select_from(query.subquery()))
    products = session.scalars(query.options(*PRODUCT_DETAILS).order_by(Product.name, Product.id)
                               .offset((page - 1) * page_size).limit(page_size))
    now = datetime.now(timezone.utc)
    return ProductPage(items=[product_view(product, now) for product in products],
                       page=page, page_size=page_size, total=total)


@router.get("/products/{product_id}", response_model=ProductView)
def get_product(product_id: PathID, session: Database, retailer: Retailer):
    product = session.scalar(visible_products().where(Product.id == product_id).options(*PRODUCT_DETAILS))
    if product is None:
        raise HTTPException(404, "Product not found.")
    return product_view(product, datetime.now(timezone.utc))

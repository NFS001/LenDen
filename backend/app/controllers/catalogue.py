from typing import Annotated

from fastapi import APIRouter, HTTPException, Query
from sqlalchemy import func, or_, select

from app.core.auth import BrowsingRetailer, Database
from app.models.core import Brand, Business, Product
from app.services.catalogue import (
    PRODUCT_DETAILS,
    PageNumber,
    PageSize,
    PathID,
    PriceFilter,
    product_view,
    utc_now,
    visible_products,
)
from app.services.ledger import reputation
from app.views.common import ProductPage, ProductView

router = APIRouter(prefix="/catalogue", tags=["Catalogue"])


@router.get("/filters")
def catalogue_filters(session: Database, retailer: BrowsingRetailer):
    rows = session.execute(
        visible_products().with_only_columns(
            Product.category,
            Product.service_area,
            Brand.id,
            Brand.name,
            Business.id,
            Business.name,
        )
    ).all()
    categories = sorted({cat for cat, _, _, _, _, _ in rows if cat})
    areas = sorted({area for _, area, _, _, _, _ in rows if area})
    brands = sorted({(bid, bname) for _, _, bid, bname, _, _ in rows}, key=lambda x: x[1].casefold())
    suppliers = sorted({(sid, sname) for _, _, _, _, sid, sname in rows}, key=lambda x: x[1].casefold())
    return {
        "categories": categories,
        "service_areas": areas,
        "brands": [{"id": bid, "name": bname} for bid, bname in brands],
        "suppliers": [{"id": sid, "name": sname} for sid, sname in suppliers],
    }


@router.get("/products", response_model=ProductPage)
def list_products(
    session: Database,
    retailer: BrowsingRetailer,
    search: Annotated[str | None, Query(max_length=100)] = None,
    category: Annotated[str | None, Query(max_length=80)] = None,
    service_area: Annotated[str | None, Query(max_length=140)] = None,
    brand_id: Annotated[int | None, Query(gt=0, le=2_147_483_647)] = None,
    supplier_id: Annotated[int | None, Query(gt=0, le=2_147_483_647)] = None,
    available: bool | None = None,
    min_price: PriceFilter | None = None,
    max_price: PriceFilter | None = None,
    page: PageNumber = 1,
    page_size: PageSize = 20,
):
    query = visible_products()
    if search and search.strip():
        term = search.strip()
        query = query.where(
            or_(
                Product.name.icontains(term, autoescape=True),
                Product.name_bn.icontains(term, autoescape=True),
                Product.sku.icontains(term, autoescape=True),
                Brand.name.icontains(term, autoescape=True),
            )
        )
    if category:
        query = query.where(func.lower(Product.category) == category.strip().lower())
    if service_area and service_area.strip():
        query = query.where(Product.service_area.icontains(service_area.strip(), autoescape=True))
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
    products = session.scalars(
        query.options(*PRODUCT_DETAILS)
        .order_by(Product.name, Product.id)
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    now = utc_now()
    suppliers = {product.supplier_id: product.supplier for product in products}
    summaries = {key: reputation(session, supplier) for key, supplier in suppliers.items()}
    return ProductPage(
        items=[product_view(product, now, summaries[product.supplier_id], retailer.area) for product in products],
        page=page,
        page_size=page_size,
        total=total,
    )


@router.get("/products/{product_id}", response_model=ProductView)
def get_product(product_id: PathID, session: Database, retailer: BrowsingRetailer):
    product = session.scalar(visible_products().where(Product.id == product_id).options(*PRODUCT_DETAILS))
    if product is None:
        raise HTTPException(404, "Product not found.")
    return product_view(product, utc_now(), reputation(session, product.supplier), retailer.area)

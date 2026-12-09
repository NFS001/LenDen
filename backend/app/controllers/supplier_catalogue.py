from datetime import datetime, timezone

from fastapi import APIRouter, HTTPException
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.core.auth import Database, Supplier
from app.services.catalogue import PageNumber, PageSize, PathID
from app.models.core import Brand, Offer, Product
from app.views.common import OfferView
from app.views.supplier_catalogue import ProductFields, ProductResult, PromotionFields

router = APIRouter(prefix="/supplier", tags=["Supplier catalogue management"])


@router.get("/brands")
def list_verified_brands(session: Database, supplier: Supplier):
    brands = session.scalars(select(Brand).where(Brand.verified.is_(True)).order_by(Brand.id)).all()
    return [{"id": b.id, "name": b.name} for b in brands]


def owned_product(session, supplier_id, product_id):
    product = session.scalar(select(Product).filter_by(id=product_id, supplier_id=supplier_id).with_for_update())
    if product is None:
        raise HTTPException(404, "Product not found")
    return product


def require_brand(session, brand_id):
    if session.scalar(select(Brand.id).filter_by(id=brand_id, verified=True)) is None:
        raise HTTPException(422, "Select a verified brand")


def save(session, duplicate_message):
    try:
        session.commit()
    except IntegrityError as error:
        session.rollback()
        if getattr(error.orig, "sqlstate", None) == "23505":
            raise HTTPException(409, duplicate_message) from error
        raise


@router.get("/products", response_model=list[ProductResult])
def list_products(session: Database, supplier: Supplier, page: PageNumber = 1, page_size: PageSize = 20):
    return session.scalars(
        select(Product).filter_by(supplier_id=supplier.id).order_by(Product.id)
        .offset((page - 1) * page_size).limit(page_size)
    ).all()


@router.post("/products", response_model=ProductResult, status_code=201)
def create_product(data: ProductFields, session: Database, supplier: Supplier):
    require_brand(session, data.brand_id)
    product = Product(supplier_id=supplier.id, **data.model_dump())
    session.add(product)
    save(session, "SKU already exists for this supplier")
    return product


@router.put("/products/{product_id}", response_model=ProductResult)
def update_product(product_id: PathID, data: ProductFields, session: Database, supplier: Supplier):
    product = owned_product(session, supplier.id, product_id)
    require_brand(session, data.brand_id)
    for key, value in data.model_dump().items():
        setattr(product, key, value)
    save(session, "SKU already exists for this supplier")
    return product


@router.post("/products/{product_id}/promotions", response_model=OfferView, status_code=201)
def create_promotion(product_id: PathID, data: PromotionFields, session: Database, supplier: Supplier):
    product = owned_product(session, supplier.id, product_id)
    if data.expires_at <= datetime.now(timezone.utc):
        raise HTTPException(422, "Promotion expiry must be in the future")
    offer = Offer(product_id=product.id, **data.model_dump())
    session.add(offer)
    save(session, "Promotion code already exists for this product")
    return offer

from datetime import datetime, timezone

from fastapi import APIRouter, HTTPException
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import selectinload

from app.core.auth import Database, ListingSupplier, Supplier
from app.services.catalogue import PageNumber, PageSize, PathID
from app.models.core import Brand, Offer, Product
from app.views.supplier_catalogue import (
    OfferManageView,
    OrderPolicyFields,
    ProductFields,
    ProductResult,
    PromotionFields,
    StockUpdate,
)

router = APIRouter(prefix="/supplier", tags=["Supplier catalogue management"])


@router.get("/brands")
def list_verified_brands(session: Database, supplier: ListingSupplier):
    brands = session.scalars(select(Brand).where(Brand.verified.is_(True)).order_by(Brand.id)).all()
    return [{"id": b.id, "name": b.name} for b in brands]


def owned_product(session, supplier_id, product_id):
    product = session.scalar(
        select(Product)
        .filter_by(id=product_id, supplier_id=supplier_id)
        .options(selectinload(Product.offers))
        .with_for_update()
    )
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


@router.get("/order-policy", response_model=OrderPolicyFields)
def get_order_policy(supplier: Supplier):
    return OrderPolicyFields(
        allows_pending_edits=supplier.allows_pending_edits,
        allows_pending_cancellations=supplier.allows_pending_cancellations,
    )


@router.put("/order-policy", response_model=OrderPolicyFields)
def update_order_policy(data: OrderPolicyFields, session: Database, supplier: Supplier):
    if session.info.get("actor_id") not in (None, supplier.id):
        raise HTTPException(403, "Only the verified supplier proprietor can change order policies.")
    supplier.allows_pending_edits = data.allows_pending_edits
    supplier.allows_pending_cancellations = data.allows_pending_cancellations
    session.commit()
    return data


@router.get("/products", response_model=list[ProductResult])
def list_products(session: Database, supplier: ListingSupplier, page: PageNumber = 1, page_size: PageSize = 20):
    return session.scalars(
        select(Product)
        .filter_by(supplier_id=supplier.id)
        .options(selectinload(Product.offers))
        .order_by(Product.id)
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()


@router.post("/products", response_model=ProductResult, status_code=201)
def create_product(data: ProductFields, session: Database, supplier: ListingSupplier):
    if data.active and not supplier.verified:
        raise HTTPException(403, "Save a draft until the business is approved.")
    if session.info.get("staff_pricing") is False:
        raise HTTPException(403, "Pricing permission is required.")
    require_brand(session, data.brand_id)
    product = Product(supplier_id=supplier.id, **data.model_dump())
    session.add(product)
    save(session, "SKU already exists for this supplier")
    session.refresh(product)
    return owned_product(session, supplier.id, product.id)


@router.put("/products/{product_id}", response_model=ProductResult)
def update_product(product_id: PathID, data: ProductFields, session: Database, supplier: ListingSupplier):
    product = owned_product(session, supplier.id, product_id)
    if "unit" not in data.model_fields_set:
        data.unit = product.unit
    if data.unit != product.unit:
        raise HTTPException(409, "Create a separate SKU for a different selling unit.")
    if data.active and not supplier.verified:
        raise HTTPException(403, "Approval is required to publish.")
    if session.info.get("staff_pricing") is False and any(
        getattr(product, key) != value for key, value in data.model_dump().items() if key != "available_packs"
    ):
        raise HTTPException(403, "This staff account can update stock only.")
    require_brand(session, data.brand_id)
    for key, value in data.model_dump().items():
        setattr(product, key, value)
    save(session, "SKU already exists for this supplier")
    return product


@router.patch("/products/{product_id}/stock", response_model=ProductResult)
def update_stock(product_id: PathID, data: StockUpdate, session: Database, supplier: ListingSupplier):
    product = owned_product(session, supplier.id, product_id)
    product.available_packs = data.available_packs
    session.commit()
    return product


def fixed_terms(product, values):
    from decimal import Decimal, ROUND_HALF_UP
    price = values.get("fixed_price")
    if price is not None:
        if price >= product.price_per_pack:
            raise HTTPException(422,"Offer price must be below the original pack price.")
        percent=(1-price/product.price_per_pack)*100
        values["percent_off"]=max(Decimal(".01"),percent.quantize(Decimal(".01"),rounding=ROUND_HALF_UP))


@router.post("/products/{product_id}/promotions", response_model=OfferManageView, status_code=201)
def create_promotion(product_id: PathID, data: PromotionFields, session: Database, supplier: Supplier):
    if session.info.get("staff_pricing") is False:
        raise HTTPException(403, "Pricing permission is required.")
    product = owned_product(session, supplier.id, product_id)
    if data.expires_at <= datetime.now(timezone.utc):
        raise HTTPException(422, "Promotion expiry must be in the future")
    now = datetime.now(timezone.utc)
    if data.starts_at and data.starts_at >= data.expires_at:
        raise HTTPException(422, "The offer must end after it starts.")
    values = data.model_dump()
    values["starts_at"] = max(data.starts_at or now, now)
    fixed_terms(product,values)
    offer = Offer(product_id=product.id, **values)
    session.add(offer)
    save(session, "Promotion code already exists for this product")
    return offer


@router.put("/products/{product_id}/promotions/{offer_id}", response_model=OfferManageView)
def update_promotion(
    product_id: PathID,
    offer_id: PathID,
    data: PromotionFields,
    session: Database,
    supplier: Supplier,
):
    if session.info.get("staff_pricing") is False:
        raise HTTPException(403, "Pricing permission is required.")
    product = owned_product(session, supplier.id, product_id)
    offer = session.scalar(select(Offer).filter_by(id=offer_id, product_id=product.id).with_for_update())
    if offer is None:
        raise HTTPException(404, "Promotion not found")
    if data.expires_at <= datetime.now(timezone.utc):
        raise HTTPException(422, "Promotion expiry must be in the future")
    now = datetime.now(timezone.utc)
    values = data.model_dump(exclude_unset=True)
    fixed_terms(product,values)
    start = values.get("starts_at", offer.starts_at)
    if not offer.target_areas and data.target_areas and (not offer.starts_at or offer.starts_at <= now):
        raise HTTPException(409, "Create a new area offer to keep this promotion's order history separate.")
    if offer.target_areas and offer.expires_at <= now:
        raise HTTPException(409, "This campaign has ended. Create a new offer.")
    if offer.starts_at and offer.starts_at <= now and offer.target_areas:
        if any(getattr(offer, k) != v for k, v in values.items() if k != "expires_at"):
            raise HTTPException(409, "This area campaign has started. Only its end date can change.")
    elif "starts_at" in values and start != offer.starts_at:
        if offer.starts_at and offer.starts_at <= now:
            raise HTTPException(409, "The start of a running campaign cannot change.")
        start = values["starts_at"] = max(start or now, now)
    if start and start >= data.expires_at:
        raise HTTPException(422, "The offer must end after it starts.")
    for key, value in values.items():
        setattr(offer, key, value)
    save(session, "Promotion code already exists for this product")
    return offer


@router.delete("/products/{product_id}/promotions/{offer_id}", status_code=204)
def delete_promotion(product_id: PathID, offer_id: PathID, session: Database, supplier: Supplier):
    if session.info.get("staff_pricing") is False:
        raise HTTPException(403, "Pricing permission is required.")
    product = owned_product(session, supplier.id, product_id)
    offer = session.scalar(select(Offer).filter_by(id=offer_id, product_id=product.id).with_for_update())
    if offer is None:
        raise HTTPException(404, "Promotion not found")
    if offer.target_areas and offer.starts_at and offer.starts_at <= datetime.now(timezone.utc):
        # Retain historical results when a published campaign is stopped.
        offer.expires_at = min(offer.expires_at, datetime.now(timezone.utc))
    else:
        session.delete(offer)
    session.commit()
    return None

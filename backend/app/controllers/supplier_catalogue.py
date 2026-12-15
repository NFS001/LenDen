from datetime import datetime, timezone

from fastapi import APIRouter, HTTPException
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import selectinload

from app.core.auth import Database, ListingSupplier, Supplier
from app.services import audit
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
    before = {
        "price_per_pack": product.price_per_pack,
        "available_packs": product.available_packs,
        "active": product.active,
    }
    for key, value in data.model_dump().items():
        setattr(product, key, value)
    action = "price_updated" if before["price_per_pack"] != product.price_per_pack else "product_updated"
    audit.record(
        session,
        actor=supplier,
        action=action,
        record_type="product",
        record_id=product.id,
        before=before,
        after={
            "price_per_pack": product.price_per_pack,
            "available_packs": product.available_packs,
            "active": product.active,
        },
        detail=f"Updated {product.sku}",
    )
    save(session, "SKU already exists for this supplier")
    return product


@router.patch("/products/{product_id}/stock", response_model=ProductResult)
def update_stock(product_id: PathID, data: StockUpdate, session: Database, supplier: ListingSupplier):
    product = owned_product(session, supplier.id, product_id)
    before_packs = product.available_packs
    product.available_packs = data.available_packs
    audit.record(
        session,
        actor=supplier,
        action="supplier_stock_updated",
        record_type="product",
        record_id=product.id,
        before={"available_packs": before_packs},
        after={"available_packs": product.available_packs, "delta": product.available_packs - before_packs},
        detail=f"Stock updated for {product.sku}",
    )
    session.commit()
    return product


@router.post("/products/{product_id}/promotions", response_model=OfferManageView, status_code=201)
def create_promotion(product_id: PathID, data: PromotionFields, session: Database, supplier: Supplier):
    if session.info.get("staff_pricing") is False:
        raise HTTPException(403, "Pricing permission is required.")
    product = owned_product(session, supplier.id, product_id)
    if data.expires_at <= datetime.now(timezone.utc):
        raise HTTPException(422, "Promotion expiry must be in the future")
    offer = Offer(product_id=product.id, **data.model_dump())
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
    for key, value in data.model_dump().items():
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
    session.delete(offer)
    session.commit()
    return None

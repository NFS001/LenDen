from sqlalchemy.orm import Session
from fastapi import HTTPException
from datetime import date
from app.models.pricing_model import SupplierProduct, ProductPromotion
from app.schemas.pricing_schema import (
    ProductCreate,
    ProductPriceUpdate,
    PromotionCreate,
    PriceCalculationRequest,
)

class PricingController:

    @staticmethod
    def create_product(db: Session, data: ProductCreate):
        existing = db.query(SupplierProduct).filter(SupplierProduct.sku_code == data.sku_code).first()
        if existing:
            raise HTTPException(status_code=400, detail="SKU code already exists")
        product = SupplierProduct(**data.model_dump())
        db.add(product)
        db.commit()
        db.refresh(product)
        return product

    @staticmethod
    def get_all_products(db: Session, supplier_id: int | None = None):
        query = db.query(SupplierProduct).filter(SupplierProduct.is_active == True)
        if supplier_id:
            query = query.filter(SupplierProduct.supplier_id == supplier_id)
        return query.all()

    @staticmethod
    def update_product_price(db: Session, product_id: int, data: ProductPriceUpdate):
        product = db.query(SupplierProduct).filter(SupplierProduct.product_id == product_id).first()
        if not product:
            raise HTTPException(status_code=404, detail="Product not found")
        product.base_unit_price = data.base_unit_price
        product.wholesale_carton_price = data.wholesale_carton_price
        product.min_order_qty = data.min_order_qty
        db.commit()
        db.refresh(product)
        return product

    @staticmethod
    def create_promotion(db: Session, data: PromotionCreate):
        product = db.query(SupplierProduct).filter(SupplierProduct.product_id == data.product_id).first()
        if not product:
            raise HTTPException(status_code=404, detail="Target product not found")
        promo = ProductPromotion(**data.model_dump())
        db.add(promo)
        db.commit()
        db.refresh(promo)
        return promo

    @staticmethod
    def get_active_promotions(db: Session):
        today = date.today()
        return (
            db.query(ProductPromotion)
            .filter(
                ProductPromotion.is_active == True,
                ProductPromotion.valid_from <= today,
                ProductPromotion.valid_to >= today,
            )
            .all()
        )

    @staticmethod
    def calculate_net_price(db: Session, req: PriceCalculationRequest):
        product = db.query(SupplierProduct).filter(SupplierProduct.product_id == req.product_id).first()
        if not product:
            raise HTTPException(status_code=404, detail="Product not found")

        unit_rate = float(product.wholesale_carton_price if req.use_carton_price else product.base_unit_price)
        gross_total = unit_rate * req.order_quantity
        discount_amount = 0.0
        free_bonus_units = 0
        applied_promo = None

        today = date.today()
        active_promos = (
            db.query(ProductPromotion)
            .filter(
                ProductPromotion.product_id == req.product_id,
                ProductPromotion.is_active == True,
                ProductPromotion.valid_from <= today,
                ProductPromotion.valid_to >= today,
                ProductPromotion.min_qualifying_qty <= req.order_quantity,
            )
            .all()
        )

        for promo in active_promos:
            val = float(promo.discount_value)
            if promo.discount_type == "PERCENTAGE":
                calc_disc = gross_total * (val / 100.0)
                if calc_disc > discount_amount:
                    discount_amount = calc_disc
                    applied_promo = promo.promo_title
            elif promo.discount_type == "FLAT_AMOUNT":
                if val > discount_amount:
                    discount_amount = val
                    applied_promo = promo.promo_title
            elif promo.discount_type == "FREE_GOODS":
                free_bonus_units = int(val)
                applied_promo = promo.promo_title

        net_payable = max(0.0, gross_total - discount_amount)
        return {
            "product_id": product.product_id,
            "product_name": product.product_name,
            "quantity_ordered": req.order_quantity,
            "unit_rate": unit_rate,
            "gross_total": round(gross_total, 2),
            "discount_amount": round(discount_amount, 2),
            "free_bonus_units": free_bonus_units,
            "applied_promotion": applied_promo,
            "net_payable": round(net_payable, 2),
        }
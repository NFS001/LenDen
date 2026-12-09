from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session
from app.config.database import get_db
from app.schemas.pricing_schema import (
    ProductCreate,
    ProductPriceUpdate,
    PromotionCreate,
    PriceCalculationRequest,
)
from app.controllers.pricing_controller import PricingController

router = APIRouter(prefix="/api/pricing", tags=["Feature 1: Supplier Pricing & Promotions"])

@router.post("/products", status_code=201)
def create_product(payload: ProductCreate, db: Session = Depends(get_db)):
    return PricingController.create_product(db, payload)

@router.get("/products")
def list_products(supplier_id: int | None = None, db: Session = Depends(get_db)):
    return PricingController.get_all_products(db, supplier_id)

@router.put("/products/{product_id}")
def update_price(product_id: int, payload: ProductPriceUpdate, db: Session = Depends(get_db)):
    return PricingController.update_product_price(db, product_id, payload)

@router.post("/promotions", status_code=201)
def create_promotion(payload: PromotionCreate, db: Session = Depends(get_db)):
    return PricingController.create_promotion(db, payload)

@router.get("/promotions/active")
def list_active_promotions(db: Session = Depends(get_db)):
    return PricingController.get_active_promotions(db)

@router.post("/calculate")
def calculate_order_price(payload: PriceCalculationRequest, db: Session = Depends(get_db)):
    return PricingController.calculate_net_price(db, payload)
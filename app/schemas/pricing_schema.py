from pydantic import BaseModel
from datetime import date
from typing import Optional

class ProductCreate(BaseModel):
    supplier_id: int
    sku_code: str
    product_name: str
    category: Optional[str] = None
    base_unit_price: float
    wholesale_carton_price: float
    units_per_carton: int = 12
    min_order_qty: int = 1

class ProductPriceUpdate(BaseModel):
    base_unit_price: float
    wholesale_carton_price: float
    min_order_qty: int

class PromotionCreate(BaseModel):
    product_id: int
    promo_title: str
    discount_type: str  # PERCENTAGE | FLAT_AMOUNT | FREE_GOODS
    discount_value: float
    min_qualifying_qty: int = 1
    valid_from: date
    valid_to: date

class PriceCalculationRequest(BaseModel):
    product_id: int
    order_quantity: int
    use_carton_price: bool = False
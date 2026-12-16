from decimal import Decimal
from pydantic import BaseModel, BeforeValidator, Field
from typing import Annotated
from app.views.supplier_catalogue import StockUnit, label


def numeric(value):
    if isinstance(value, bool) or not isinstance(value, (int, float, Decimal)):
        raise ValueError("Use a numeric quantity.")
    return value


Amount = Annotated[Decimal, Field(gt=0, le=2147483647, max_digits=13, decimal_places=3),
                   BeforeValidator(numeric)]


class StoreItemInput(BaseModel):
    unit_price: Decimal | None = Field(default=None, ge=0, max_digits=14, decimal_places=2)
    unit: StockUnit = "piece"
    name: Annotated[str, label(140)]
    brand: Annotated[str, label(100)] | None = None
    barcode: Annotated[str, label(80)] | None = None
    units: Amount = Decimal(1)
    opening: Annotated[Decimal, Field(ge=0, le=2147483647, max_digits=13, decimal_places=3), BeforeValidator(numeric)] = Decimal(0)


class BarcodeInput(BaseModel):
    barcode: Annotated[str, label(80)]
    units: Amount


class StockItemView(BaseModel):
    item_id: int
    name: str
    quantity: Decimal
    unit: str | None


class SaleRequest(BaseModel):
    unit_price: Decimal | None = Field(default=None, ge=0, max_digits=14, decimal_places=2)
    quantity: Amount


class SaleReceipt(BaseModel):
    movement_id: int
    item_id: int
    quantity_sold: Decimal
    quantity_remaining: Decimal


class PurchaseReceiptRequest(BaseModel):
    unit_price: Decimal | None = Field(default=None, ge=0, max_digits=14, decimal_places=2)
    quantity: Amount


class DamageRequest(BaseModel):
    quantity: Amount


class DamageReceipt(BaseModel):
    movement_id: int
    item_id: int
    quantity_damaged: Decimal
    quantity_remaining: Decimal


class PurchaseReceipt(BaseModel):
    movement_id: int
    item_id: int
    quantity_received: Decimal
    quantity_remaining: Decimal

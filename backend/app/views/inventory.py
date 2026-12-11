from pydantic import BaseModel, Field
from typing import Annotated
from app.views.supplier_catalogue import Positive, label


class StoreItemInput(BaseModel):
    name: Annotated[str, label(140)]


class BarcodeInput(BaseModel):
    barcode: Annotated[str, label(80)]
    units: Positive


class StockItemView(BaseModel):
    item_id: int
    name: str
    quantity: int
    unit: str | None


class SaleRequest(BaseModel):
    quantity: int = Field(strict=True, gt=0)


class SaleReceipt(BaseModel):
    movement_id: int
    item_id: int
    quantity_sold: int
    quantity_remaining: int


class PurchaseReceiptRequest(BaseModel):
    quantity: int = Field(strict=True, gt=0, le=2_147_483_647)


class DamageRequest(BaseModel):
    quantity: int = Field(strict=True, gt=0)


class DamageReceipt(BaseModel):
    movement_id: int
    item_id: int
    quantity_damaged: int
    quantity_remaining: int


class PurchaseReceipt(BaseModel):
    movement_id: int
    item_id: int
    quantity_received: int
    quantity_remaining: int

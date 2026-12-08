from collections.abc import Callable

from fastapi import APIRouter, HTTPException

from .models import StockItem
from .receipts import StockCapacityExceeded
from .stock_reductions import InsufficientStock
from .views import DamageReceipt, DamageRequest, PurchaseReceipt, PurchaseReceiptRequest, SaleReceipt, SaleRequest, StockItemView


def inventory_router(
    find_item: Callable[[int], StockItem | None],
    sell_item: Callable[[int, int], SaleReceipt | None],
    receive_item: Callable[[int, int], PurchaseReceipt | None],
    damage_item: Callable[[int, int], DamageReceipt | None],
) -> APIRouter:
    """All operations are bound to the current retailer's store."""
    router = APIRouter(prefix="/inventory")

    @router.get("/items/{item_id}", response_model=StockItemView)
    def read_item(item_id: int) -> StockItem:
        item = find_item(item_id)
        if item is None:
            raise HTTPException(status_code=404, detail="Inventory item not found")
        return item

    @router.post("/items/{item_id}/sales", status_code=201)
    def sell(item_id: int, sale: SaleRequest) -> SaleReceipt:
        try:
            receipt = sell_item(item_id, sale.quantity)
        except InsufficientStock:
            raise HTTPException(status_code=409, detail="Insufficient stock for this sale") from None
        if receipt is None:
            raise HTTPException(status_code=404, detail="Inventory item not found")
        return receipt

    @router.post("/items/{item_id}/receipts", status_code=201)
    def receive(item_id: int, delivery: PurchaseReceiptRequest) -> PurchaseReceipt:
        try:
            receipt = receive_item(item_id, delivery.quantity)
        except StockCapacityExceeded:
            raise HTTPException(status_code=409, detail="Receipt would exceed maximum stock quantity") from None
        if receipt is None:
            raise HTTPException(status_code=404, detail="Inventory item not found")
        return receipt

    @router.post("/items/{item_id}/damage", status_code=201)
    def damage(item_id: int, report: DamageRequest) -> DamageReceipt:
        try:
            receipt = damage_item(item_id, report.quantity)
        except InsufficientStock:
            raise HTTPException(status_code=409, detail="Damaged quantity exceeds sellable stock") from None
        if receipt is None:
            raise HTTPException(status_code=404, detail="Inventory item not found")
        return receipt

    return router

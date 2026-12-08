from collections.abc import Callable

from fastapi import APIRouter, HTTPException

from .models import StockItem
from .sales import InsufficientStock
from .views import SaleReceipt, SaleRequest, StockItemView


def inventory_router(
    find_item: Callable[[int], StockItem | None],
    sell_item: Callable[[int, int], SaleReceipt | None],
) -> APIRouter:
    """Both operations are bound to the current retailer's store."""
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

    return router

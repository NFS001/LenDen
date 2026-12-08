from collections.abc import Callable

from fastapi import APIRouter, HTTPException

from .models import StockItem
from .views import StockItemView


def inventory_router(find_item: Callable[[int], StockItem | None]) -> APIRouter:
    """find_item must restrict lookups to the current retailer's store."""
    router = APIRouter(prefix="/inventory")

    @router.get("/items/{item_id}", response_model=StockItemView)
    def read_item(item_id: int) -> StockItem:
        item = find_item(item_id)
        if item is None:
            raise HTTPException(status_code=404, detail="Inventory item not found")
        return item

    return router

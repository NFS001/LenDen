from sqlalchemy import Engine

from .stock_reductions import reduce_stock
from .views import SaleReceipt


def record_sale(engine: Engine, store_id: str, item_id: int, quantity: int) -> SaleReceipt | None:
    """Record a validated positive sale for the server-selected store."""
    result = reduce_stock(engine, store_id, item_id, quantity, "sale")
    if result is None:
        return None
    movement_id, remaining = result
    return SaleReceipt(movement_id=movement_id, item_id=item_id, quantity_sold=quantity, quantity_remaining=remaining)

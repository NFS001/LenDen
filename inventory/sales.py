from sqlalchemy import Engine, select
from sqlalchemy.orm import Session

from .models import StockBalance, StockMovement
from .views import SaleReceipt


class InsufficientStock(Exception):
    pass


def record_sale(engine: Engine, store_id: str, item_id: int, quantity: int) -> SaleReceipt | None:
    """Record a validated positive sale for the server-selected store."""
    with Session(engine) as session, session.begin():
        balance = session.scalar(
            select(StockBalance)
            .where(StockBalance.item_id == item_id, StockBalance.store_id == store_id)
            .with_for_update()
        )
        if balance is None:
            return None
        if quantity > balance.quantity:
            raise InsufficientStock

        balance.quantity -= quantity
        movement = StockMovement(item_id=item_id, movement_type="sale", quantity_change=-quantity)
        session.add(movement)
        session.flush()
        return SaleReceipt(
            movement_id=movement.movement_id,
            item_id=item_id,
            quantity_sold=quantity,
            quantity_remaining=balance.quantity,
        )

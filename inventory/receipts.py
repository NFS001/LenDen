from sqlalchemy import Engine, select
from sqlalchemy.orm import Session

from .models import StockBalance, StockMovement
from .views import PurchaseReceipt


class StockCapacityExceeded(Exception):
    pass


def receive_stock(engine: Engine, store_id: str, item_id: int, quantity: int) -> PurchaseReceipt | None:
    """Receive a validated number of stock units into the server-selected store."""
    with Session(engine) as session, session.begin():
        balance = session.scalar(
            select(StockBalance)
            .where(StockBalance.store_id == store_id, StockBalance.item_id == item_id)
            .with_for_update()
        )
        if balance is None:
            return None
        if balance.quantity + quantity > 2_147_483_647:  # PostgreSQL INTEGER limit
            raise StockCapacityExceeded

        balance.quantity += quantity
        movement = StockMovement(item_id=item_id, movement_type="purchase_received", quantity_change=quantity)
        session.add(movement)
        session.flush()
        return PurchaseReceipt(
            movement_id=movement.movement_id,
            item_id=item_id,
            quantity_received=quantity,
            quantity_remaining=balance.quantity,
        )

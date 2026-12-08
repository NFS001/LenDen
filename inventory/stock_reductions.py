from typing import Literal

from sqlalchemy import Engine, select
from sqlalchemy.orm import Session

from .models import StockBalance, StockMovement


class InsufficientStock(Exception):
    pass


def reduce_stock(
    engine: Engine, store_id: str, item_id: int, quantity: int, reason: Literal["sale", "damaged"]
) -> tuple[int, int] | None:
    """Return the movement ID and remaining quantity for a validated reduction."""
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
        movement = StockMovement(item_id=item_id, movement_type=reason, quantity_change=-quantity)
        session.add(movement)
        session.flush()
        return movement.movement_id, balance.quantity

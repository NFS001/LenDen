from fastapi import HTTPException

from app.models.inventory import StockMovement


def movement(session, balance, quantity, kind):
    remaining = balance.quantity + quantity
    if not 0 <= remaining <= 2147483647:
        raise HTTPException(409, "Quantity exceeds available stock or storage capacity")
    balance.quantity = remaining
    entry = StockMovement(item_id=balance.item_id, movement_type=kind, quantity_change=quantity)
    session.add(entry)
    session.flush()
    return entry

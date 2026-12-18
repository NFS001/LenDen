from fastapi import HTTPException

from app.models.inventory import StockMovement


def validate_amount(balance, quantity):
    if balance.unit == "piece" and quantity != int(quantity):
        raise HTTPException(422, "Enter a whole number of pieces.")


def movement(session, balance, quantity, kind, *, shortage_case_id=None):
    validate_amount(balance, quantity)
    remaining = balance.quantity + quantity
    if not 0 <= remaining <= 2147483647:
        raise HTTPException(409, "Quantity exceeds available stock or storage capacity")
    balance.quantity = remaining
    entry = StockMovement(item_id=balance.item_id, movement_type=kind, quantity_change=quantity, shortage_case_id=shortage_case_id)
    entry.actor_id = session.info.get("actor_id")
    entry.actor_name = session.info.get("actor_name")
    session.add(entry)
    session.flush()
    return entry

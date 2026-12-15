from fastapi import HTTPException

from app.models.inventory import StockMovement
from app.services import audit
from app.services.notifications import notify


def validate_amount(balance, quantity):
    if balance.unit == "piece" and quantity != int(quantity):
        raise HTTPException(422, "Enter a whole number of pieces.")


def movement(session, balance, quantity, kind):
    validate_amount(balance, quantity)
    before_qty = balance.quantity
    remaining = balance.quantity + quantity
    if not 0 <= remaining <= 2147483647:
        raise HTTPException(409, "Quantity exceeds available stock or storage capacity")
    balance.quantity = remaining
    entry = StockMovement(item_id=balance.item_id, movement_type=kind, quantity_change=quantity)
    entry.actor_id = session.info.get("actor_id")
    entry.actor_name = session.info.get("actor_name")
    session.add(entry)
    session.flush()
    audit.record(
        session,
        action="stock_adjusted",
        record_type="stock_balance",
        record_id=balance.item_id,
        before={"quantity": before_qty},
        after={"quantity": balance.quantity, "delta": quantity, "movement_type": kind},
        detail=f"{kind} ({quantity:+g} {balance.unit})",
    )
    if quantity < 0 and balance.quantity <= 5 and balance.store_id.isdigit():
        notify(
            session,
            business_id=int(balance.store_id),
            category="low_stock",
            title="Low stock alert",
            body=f"Inventory item #{balance.item_id} is low ({balance.quantity:g} {balance.unit} remaining).",
            link="/inventory",
            related_type="stock_balance",
            related_id=balance.item_id,
        )
    return entry

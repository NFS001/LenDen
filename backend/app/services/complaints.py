from dataclasses import dataclass

from sqlalchemy.orm import Session

from app.core import db
from app.models.core import Order


@dataclass(frozen=True)
class ComplaintOrder:
    """Order details needed to authorize and route a complaint."""

    store_id: str
    supplier_id: str
    line_ids: frozenset[str]


def find_order(key: str) -> ComplaintOrder | None:
    if not key.isascii() or not key.isdecimal() or len(key) > 10 or not 0 < int(key) <= 2147483647:
        return None
    with Session(db.get_engine()) as session:
        order = session.get(Order, int(key))
        if order:
            return ComplaintOrder(
                str(order.retailer_id),
                str(order.supplier_id),
                frozenset(str(line.id) for line in order.items),
            )
    return None

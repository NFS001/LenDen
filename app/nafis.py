from sqlalchemy.orm import Session

from app import db
from app.auth import Retailer, Supplier
from app.models import Order
from app.verification import Admin
from complaints.controllers import complaints_router, supplier_complaints_router
from complaints.decisions import decision_router
from complaints.orders import ComplaintOrder
from inventory.integrated import router as inventory_router
from returns.controllers import router as returns_router


def current_store(actor: Retailer):
    return str(actor.id)


def current_supplier(actor: Supplier):
    return str(actor.id)


def current_admin(actor: Admin):
    return str(actor.id)


def find_order(key):
    if not key.isascii() or not key.isdecimal() or len(key) > 10 or not 0 < int(key) <= 2147483647:
        return None
    with Session(db.get_engine()) as session:
        order = session.get(Order, int(key))
        if order:
            return ComplaintOrder(str(order.retailer_id), str(order.supplier_id),
                                  frozenset(str(line.id) for line in order.items))
    return None


def install(app):
    def engine():
        return db.get_engine()

    app.include_router(inventory_router)
    app.include_router(returns_router)
    app.include_router(complaints_router(engine, current_store, find_order))
    app.include_router(supplier_complaints_router(engine, current_supplier))
    app.include_router(decision_router(engine, current_store, current_admin))

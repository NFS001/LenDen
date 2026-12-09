"""Local lesson app using one fictional shop."""

import os

from fastapi import Depends, FastAPI, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from complaints.controllers import complaints_router, supplier_complaints_router
from complaints.decisions import decision_router
from complaints.dev_fixtures import DEMO_ORDERS

from .controllers import inventory_router
from .database import create_inventory_engine
from .dev_fixtures import DEMO_CATALOGUE, DEV_STORE
from .models import StockBalance, StockItem
from .receipts import receive_stock
from .sales import record_sale
from .stock_reductions import reduce_stock
from .views import DamageReceipt, PurchaseReceipt, SaleReceipt

engine = create_inventory_engine()


def find_store_item(item_id: int) -> StockItem | None:
    query = select(StockBalance).where(
        StockBalance.item_id == item_id,
        StockBalance.store_id == DEV_STORE,
    )
    with Session(engine) as session:
        balance = session.scalar(query)
        if balance is None:
            return None
        name, unit = DEMO_CATALOGUE.get(balance.sku_id, (balance.sku_id, None))
        return StockItem(balance.item_id, name, balance.quantity, unit)

def sell_store_item(item_id: int, quantity: int) -> SaleReceipt | None:
    return record_sale(engine, DEV_STORE, item_id, quantity)


def receive_store_item(item_id: int, quantity: int) -> PurchaseReceipt | None:
    return receive_stock(engine, DEV_STORE, item_id, quantity)


def damage_store_item(item_id: int, quantity: int) -> DamageReceipt | None:
    result = reduce_stock(engine, DEV_STORE, item_id, quantity, "damaged")
    if result is None:
        return None
    movement_id, remaining = result
    return DamageReceipt(movement_id=movement_id, item_id=item_id, quantity_damaged=quantity, quantity_remaining=remaining)


demo_role = os.environ.get("LENDEN_DEMO_ROLE", "retailer")
if demo_role not in {"retailer", "supplier", "administrator"}:
    raise ValueError("LENDEN_DEMO_ROLE must be retailer, supplier or administrator")


def current_store() -> str:
    if demo_role != "retailer":
        raise HTTPException(status_code=403, detail="Retailer access required")
    return DEV_STORE


def current_supplier() -> str:
    if demo_role != "supplier":
        raise HTTPException(status_code=403, detail="Supplier access required")
    return "demo-supplier"


def current_admin() -> str:
    if demo_role != "administrator":
        raise HTTPException(status_code=403, detail="Administrator access required")
    return "demo-admin"


app = FastAPI(title="LenDen development API")
app.include_router(
    inventory_router(find_store_item, sell_store_item, receive_store_item, damage_store_item),
    dependencies=[Depends(current_store)],
)
app.include_router(complaints_router(engine, current_store, DEMO_ORDERS.get))
app.include_router(supplier_complaints_router(engine, current_supplier))
app.include_router(decision_router(engine, current_store, current_admin))

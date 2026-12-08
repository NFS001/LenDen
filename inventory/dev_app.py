"""Local lesson app using one fictional shop."""

from fastapi import FastAPI

from .controllers import inventory_router
from .models import StockItem

demo_stock = {1: StockItem(item_id=1, name="Rice", quantity=12, unit="bag")}

app = FastAPI(title="LenDen inventory practice")
app.include_router(inventory_router(demo_stock.get))

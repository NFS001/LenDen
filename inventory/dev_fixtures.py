"""Local stand-ins for the store identity and catalogue, plus optional demo rows."""

from sqlalchemy.dialects.postgresql import insert
from sqlalchemy import select

from .database import create_inventory_engine
from .models import StockBalance

DEV_STORE = "demo-nafis"
DEMO_CATALOGUE = {"demo-rice-bag": ("Rice", "bag")}


def seed_demo() -> None:
    engine = create_inventory_engine()
    with engine.begin() as connection:
        for store, quantity in [(DEV_STORE, 12), ("demo-other", 30)]:
            values = {"store_id": store, "sku_id": "demo-rice-bag", "quantity": quantity}
            statement = insert(StockBalance).values(**values)
            connection.execute(statement.on_conflict_do_nothing(index_elements=["store_id", "sku_id"]))
            item_id = connection.execute(
                select(StockBalance.item_id).where(
                    StockBalance.store_id == store, StockBalance.sku_id == values["sku_id"]
                )
            ).scalar_one()
            print(f"{store}: /inventory/items/{item_id}")


if __name__ == "__main__":
    seed_demo()

from pydantic import BaseModel


class StockItemView(BaseModel):
    item_id: int
    name: str
    quantity: int
    unit: str | None

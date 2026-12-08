from dataclasses import dataclass


@dataclass(frozen=True)
class StockItem:
    item_id: int
    name: str
    quantity: int
    unit: str

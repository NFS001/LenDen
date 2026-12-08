from dataclasses import dataclass

from sqlalchemy import CheckConstraint, UniqueConstraint
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


@dataclass(frozen=True)
class StockItem:
    item_id: int
    name: str
    quantity: int
    unit: str | None


class Base(DeclarativeBase):
    pass


class StockBalance(Base):
    __tablename__ = "inventory_stock_balances"
    __table_args__ = (
        UniqueConstraint("store_id", "sku_id", name="uq_inventory_store_sku"),
        CheckConstraint("quantity >= 0", name="ck_inventory_nonnegative_quantity"),
    )

    item_id: Mapped[int] = mapped_column(primary_key=True)
    store_id: Mapped[str]
    sku_id: Mapped[str]
    quantity: Mapped[int]

from decimal import Decimal
from dataclasses import dataclass
from datetime import datetime

from sqlalchemy import Numeric, CheckConstraint, DateTime, ForeignKey, UniqueConstraint, func
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


@dataclass(frozen=True)
class StockItem:
    item_id: int
    name: str
    quantity: Decimal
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
    local_name: Mapped[str | None]
    local_brand: Mapped[str | None]
    unit: Mapped[str] = mapped_column(server_default="piece")
    quantity: Mapped[Decimal] = mapped_column(Numeric(13, 3))


class ItemBarcode(Base):
    __tablename__ = "inventory_barcodes"

    store_id: Mapped[str] = mapped_column(primary_key=True)
    barcode: Mapped[str] = mapped_column(primary_key=True)
    item_id: Mapped[int] = mapped_column(ForeignKey("inventory_stock_balances.item_id"))
    units: Mapped[Decimal] = mapped_column(Numeric(13, 3))


class StockMovement(Base):
    __tablename__ = "inventory_stock_movements"
    __table_args__ = (
        CheckConstraint(
            "(movement_type = 'demo_reset' AND quantity_change <> 0) OR "
            "(movement_type IN ('sale', 'damaged', 'return_handover') AND quantity_change < 0) OR "
            "(movement_type IN ('purchase_received', 'replacement_received') AND quantity_change > 0)",
            name="ck_inventory_movement_direction",
        ),
    )

    unit_price: Mapped[Decimal | None] = mapped_column(Numeric(14,2))
    unit_cost: Mapped[Decimal | None] = mapped_column(Numeric(14,4))
    movement_id: Mapped[int] = mapped_column(primary_key=True)
    actor_id: Mapped[int | None]
    actor_name: Mapped[str | None]
    item_id: Mapped[int] = mapped_column(ForeignKey("inventory_stock_balances.item_id"))
    shortage_case_id: Mapped[int | None]
    movement_type: Mapped[str]
    quantity_change: Mapped[Decimal] = mapped_column(Numeric(13, 3))
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

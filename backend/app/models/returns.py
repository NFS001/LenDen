from uuid import UUID
from datetime import datetime
from sqlalchemy import DateTime

from sqlalchemy import CheckConstraint, ForeignKey, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.core import Base, OrderItem, Product
from app.models.inventory import StockBalance, StockMovement


class DeliveryReceipt(Base):
    __tablename__ = "retailer_delivery_receipts"
    __table_args__ = (
        UniqueConstraint("line_id", "product_id"),
        CheckConstraint("units > 0 AND pack_size > 0"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    line_id: Mapped[int] = mapped_column(ForeignKey("order_items.id"))
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id"))
    item_id: Mapped[int] = mapped_column(ForeignKey(StockBalance.item_id))
    pack_size: Mapped[int]
    units: Mapped[int]
    line: Mapped[OrderItem] = relationship()
    product: Mapped[Product] = relationship()


class ReturnCase(Base):
    __tablename__ = "retailer_return_cases"
    __table_args__ = (CheckConstraint("quantity > 0"), UniqueConstraint("receipt_id", "request_id"))

    id: Mapped[int] = mapped_column(primary_key=True)
    receipt_id: Mapped[int] = mapped_column(ForeignKey("retailer_delivery_receipts.id"), index=True)
    request_id: Mapped[UUID]
    quantity: Mapped[int]
    damage_id: Mapped[int | None] = mapped_column(ForeignKey(StockMovement.movement_id))
    reason: Mapped[str]
    requested_remedy: Mapped[str]
    remedy: Mapped[str]
    status: Mapped[str]
    refund_received_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    decision_reason: Mapped[str | None]
    reference: Mapped[str | None]
    receipt: Mapped[DeliveryReceipt] = relationship()

    @property
    def product_name(self):
        return self.receipt.product.name

    @property
    def product_id(self):
        return self.receipt.product_id

    @property
    def order_id(self):
        return self.receipt.line.order_id

    @property
    def line_id(self):
        return self.receipt.line_id

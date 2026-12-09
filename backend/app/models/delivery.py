from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, JSON, String
from sqlalchemy.orm import Mapped, mapped_column

from app.models.core import Base


class DeliveryProof(Base):
    __tablename__ = "delivery_proofs"

    order_id: Mapped[int] = mapped_column(ForeignKey("orders.id"), primary_key=True)
    recipient: Mapped[str] = mapped_column(String(120))
    driver_reference: Mapped[str] = mapped_column(String(100))
    delivered_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    quantities: Mapped[list[dict]] = mapped_column(JSON)

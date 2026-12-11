from datetime import date, datetime

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.core import Base


class DeliveryPlan(Base):
    __tablename__ = "delivery_plans"
    __table_args__ = (
        UniqueConstraint("driver_token_hash", name="uq_delivery_plans_driver_token"),
        CheckConstraint("capacity_packs > 0"),
        CheckConstraint("start_lat BETWEEN -90 AND 90 AND start_lng BETWEEN -180 AND 180"),
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    supplier_id: Mapped[int] = mapped_column(ForeignKey("businesses.id"), index=True)
    driver_reference: Mapped[str] = mapped_column(String(100))
    driver_token_hash: Mapped[str | None] = mapped_column(String(64))
    driver_token_expiry: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    delivery_date: Mapped[date]
    area: Mapped[str] = mapped_column(String(140))
    capacity_packs: Mapped[int]
    routing_method: Mapped[str] = mapped_column(String(24), server_default="estimated_distance")
    start_lat: Mapped[float]
    start_lng: Mapped[float]
    stops: Mapped[list["DeliveryStop"]] = relationship(order_by="DeliveryStop.sequence")


class DeliveryStop(Base):
    __tablename__ = "delivery_plan_stops"
    __table_args__ = (
        CheckConstraint("packs > 0 AND sequence > 0"),
        CheckConstraint("latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180"),
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    plan_id: Mapped[int] = mapped_column(ForeignKey("delivery_plans.id"), index=True)
    order_id: Mapped[int] = mapped_column(ForeignKey("orders.id"), unique=True)
    packs: Mapped[int]
    sequence: Mapped[int]
    latitude: Mapped[float]
    longitude: Mapped[float]
    priority: Mapped[bool]

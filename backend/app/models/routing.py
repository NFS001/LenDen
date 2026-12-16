from datetime import date, datetime

from sqlalchemy import JSON, CheckConstraint, DateTime, ForeignKey, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.core import Base


class FleetDriver(Base):
    suspended: Mapped[bool] = mapped_column(server_default="false")
    recovery: Mapped[dict | None] = mapped_column(JSON)
    session_version: Mapped[int] = mapped_column(server_default="0")
    __tablename__ = "fleet_drivers"
    id: Mapped[int] = mapped_column(primary_key=True)
    supplier_id: Mapped[int] = mapped_column(ForeignKey("businesses.id"), index=True)
    phone: Mapped[str] = mapped_column(String(16))
    status: Mapped[str] = mapped_column(String(16))
    invite_hash: Mapped[str | None] = mapped_column(String(64), unique=True)
    profile_photo: Mapped[bytes | None] = mapped_column(deferred=True)
    password_hash: Mapped[str | None] = mapped_column(String(255))
    locked_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    invited_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    attempts: Mapped[int] = mapped_column(server_default="0")
    name: Mapped[str | None] = mapped_column(String(80))
    licence: Mapped[str | None] = mapped_column(String(48))
    expires: Mapped[date | None]
    document: Mapped[str | None] = mapped_column(String(100))
    vehicle: Mapped[str | None] = mapped_column(String(40))
    plate: Mapped[str | None] = mapped_column(String(48))
    capacity: Mapped[int | None]
    available: Mapped[bool] = mapped_column(server_default="true")
    reviewed_by: Mapped[int | None] = mapped_column(ForeignKey("businesses.id"))
    reason: Mapped[str | None] = mapped_column(String(250))
    is_sample: Mapped[bool] = mapped_column(server_default="false")


class DeliveryPlan(Base):
    __tablename__ = "delivery_plans"
    __table_args__ = (
        UniqueConstraint("driver_id", "delivery_date", name="uq_driver_day"),
        CheckConstraint("capacity_packs > 0"),
        CheckConstraint("start_lat BETWEEN -90 AND 90 AND start_lng BETWEEN -180 AND 180"),
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    supplier_id: Mapped[int] = mapped_column(ForeignKey("businesses.id"), index=True)
    driver_id: Mapped[int | None] = mapped_column(ForeignKey("fleet_drivers.id"))
    completed_driver_id: Mapped[int | None] = mapped_column(ForeignKey("fleet_drivers.id"))
    driver_position: Mapped[dict | None] = mapped_column(JSON)
    assigned_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    seen_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    driver_reference: Mapped[str] = mapped_column(String(100))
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

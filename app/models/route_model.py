from sqlalchemy import Column, Integer, String, Numeric, Text, Date, Enum, ForeignKey
from sqlalchemy.orm import relationship
from app.config.database import Base

class DeliveryRoute(Base):
    __tablename__ = "delivery_routes"

    route_id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    route_name = Column(String(100), nullable=False)
    driver_id = Column(Integer, nullable=False)
    route_date = Column(Date, nullable=False)
    start_lat = Column(Numeric(10, 8), nullable=False)
    start_lng = Column(Numeric(11, 8), nullable=False)
    status = Column(Enum("PLANNED", "IN_PROGRESS", "COMPLETED", native_enum=False), default="PLANNED")

    stops = relationship("RouteStop", back_populates="route", cascade="all, delete-orphan")


class RouteStop(Base):
    __tablename__ = "route_stops"

    stop_id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    route_id = Column(Integer, ForeignKey("delivery_routes.route_id"), nullable=False)
    stop_sequence = Column(Integer, nullable=False)
    shop_name = Column(String(120), nullable=False)
    latitude = Column(Numeric(10, 8), nullable=False)
    longitude = Column(Numeric(11, 8), nullable=False)
    priority_level = Column(Enum("HIGH", "NORMAL", native_enum=False), default="NORMAL")
    memo_notes = Column(Text, nullable=True)
    visit_status = Column(Enum("PENDING", "VISITED", "SKIPPED", native_enum=False), default="PENDING")

    route = relationship("DeliveryRoute", back_populates="stops")
from datetime import date, datetime
from uuid import UUID
from decimal import Decimal

from sqlalchemy import Boolean, CheckConstraint, DateTime, JSON, Numeric, String, Date, ForeignKey, Integer, UniqueConstraint, Uuid, func, text
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


class Base(DeclarativeBase):
    pass


MONEY = Numeric(16, 2)
PERCENT = Numeric(5, 2)


class Business(Base):
    suspended: Mapped[bool] = mapped_column(server_default="false")
    recovery: Mapped[dict | None] = mapped_column(JSON)
    session_version: Mapped[int] = mapped_column(server_default="0")
    permissions: Mapped[dict] = mapped_column(JSON, server_default="{}")
    preferences: Mapped[dict] = mapped_column(JSON, server_default="{}")
    advance_percent: Mapped[int] = mapped_column(server_default="20")
    credit_days: Mapped[int] = mapped_column(server_default="14")
    __tablename__ = "businesses"
    __table_args__ = (
        CheckConstraint("role IN ('retailer', 'supplier', 'admin', 'agent')", name="business_role"),
        CheckConstraint(
            "verification_status IN ('pending', 'needs_review', 'approved', 'rejected')",
            name="business_verification_status",
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(120))
    email: Mapped[str] = mapped_column(String(254), unique=True)
    profile_photo: Mapped[bytes | None] = mapped_column(deferred=True)
    password_hash: Mapped[str] = mapped_column(String(255))
    role: Mapped[str] = mapped_column(String(16))
    verified: Mapped[bool] = mapped_column(Boolean, default=False)
    allows_pending_edits: Mapped[bool] = mapped_column(Boolean, default=False)
    allows_pending_cancellations: Mapped[bool] = mapped_column(Boolean, default=False)
    owner_name: Mapped[str | None] = mapped_column(String(120))
    phone: Mapped[str | None] = mapped_column(String(16), unique=True)  # normalised +8801XXXXXXXXX
    address: Mapped[str | None] = mapped_column(String(255))
    area: Mapped[str | None] = mapped_column(String(100))
    trade_license_no: Mapped[str | None] = mapped_column(String(40))
    tin: Mapped[str | None] = mapped_column(String(20))
    phone_verified: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))
    registration_mode: Mapped[str] = mapped_column(String(12), server_default="production")
    represents_id: Mapped[int | None] = mapped_column(ForeignKey("businesses.id"))
    staff_active: Mapped[bool] = mapped_column(Boolean, server_default=text("false"))
    entrance_lat: Mapped[float | None]
    entrance_lng: Mapped[float | None]
    depot_lat: Mapped[float | None]
    depot_lng: Mapped[float | None]
    pricing_allowed: Mapped[bool] = mapped_column(Boolean, server_default=text("false"))
    identity_passed: Mapped[bool] = mapped_column(Boolean, server_default=text("false"))
    ekyc_session_id: Mapped[str | None] = mapped_column(String(200))
    ekyc_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    nid_subject_hash: Mapped[str | None] = mapped_column(String(64), index=True)
    identity_mismatch_count: Mapped[int] = mapped_column(Integer, default=0, server_default=text("0"))
    assistance_requested: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))
    permanently_rejected: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))
    verification_status: Mapped[str] = mapped_column(String(16), default="pending", server_default="pending")
    verification_reason: Mapped[str | None] = mapped_column(String(400))
    correction_document: Mapped[str | None] = mapped_column(String(24))
    correction_items: Mapped[list[dict] | None] = mapped_column(JSON)
    staff_invite_code_hash: Mapped[str | None] = mapped_column(String(64))
    staff_invite_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    staff_confirmation_code_hash: Mapped[str | None] = mapped_column(String(64))
    staff_confirmation_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    pending_identity_update: Mapped[dict | None] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Brand(Base):
    __tablename__ = "brands"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(120), unique=True)
    verified: Mapped[bool] = mapped_column(Boolean, default=False)


class Product(Base):
    __tablename__ = "products"
    __table_args__ = (
        UniqueConstraint("supplier_id", "sku"),
        CheckConstraint("price_per_pack >= 0 AND available_packs >= 0", name="product_nonnegative"),
        CheckConstraint("units_per_pack > 0 AND minimum_packs > 0 AND lead_time_days >= 0",
                        name="product_pack_rules"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    supplier_id: Mapped[int] = mapped_column(ForeignKey("businesses.id"), index=True)
    brand_id: Mapped[int] = mapped_column(ForeignKey("brands.id"), index=True)
    sku: Mapped[str] = mapped_column(String(64))
    name: Mapped[str] = mapped_column(String(140))
    name_bn: Mapped[str | None] = mapped_column(String(140))
    image_path: Mapped[str | None] = mapped_column(String(240))
    category: Mapped[str] = mapped_column(String(80), index=True)
    pack_label: Mapped[str] = mapped_column(String(80))
    unit: Mapped[str] = mapped_column(server_default="piece")
    units_per_pack: Mapped[int]
    retail_price: Mapped[Decimal | None] = mapped_column(MONEY)
    selling_label: Mapped[str | None] = mapped_column(String(24))
    price_per_pack: Mapped[Decimal] = mapped_column(MONEY)
    available_packs: Mapped[int]
    minimum_packs: Mapped[int]
    lead_time_days: Mapped[int]
    service_area: Mapped[str] = mapped_column(String(140))
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    supplier: Mapped[Business] = relationship()
    brand: Mapped[Brand] = relationship()
    offers: Mapped[list["Offer"]] = relationship(order_by="Offer.id")


class Offer(Base):
    fixed_price: Mapped[Decimal | None] = mapped_column(MONEY)
    target_areas: Mapped[list[str]] = mapped_column(JSON, server_default="[]")
    starts_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    __tablename__ = "offers"
    __table_args__ = (
        UniqueConstraint("product_id", "code"),
        CheckConstraint("percent_off > 0 AND percent_off <= 100 AND minimum_packs > 0",
                        name="offer_rules"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id"), index=True)
    code: Mapped[str] = mapped_column(String(64))
    label: Mapped[str] = mapped_column(String(100))
    percent_off: Mapped[Decimal] = mapped_column(PERCENT)
    minimum_packs: Mapped[int]
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class ReorderRecommendation(Base):
    __tablename__ = "reorder_recommendations"
    __table_args__ = (
        UniqueConstraint("retailer_id", "product_id"),
        CheckConstraint("suggested_packs > 0", name="positive_suggestion"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    retailer_id: Mapped[int] = mapped_column(ForeignKey("businesses.id"))
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id"))
    suggested_packs: Mapped[int]
    active: Mapped[bool] = mapped_column(Boolean, server_default=text("true"))


class Order(Base):
    advance_percent: Mapped[int] = mapped_column(server_default="20")
    credit_days: Mapped[int] = mapped_column(server_default="14")
    payment_method: Mapped[str] = mapped_column(String(24), server_default="flex")
    dispute_photos: Mapped[dict | None] = mapped_column(JSON, deferred=True)
    quantity_review: Mapped[dict | None] = mapped_column(JSON)
    delivery_challenge: Mapped[dict | None] = mapped_column(JSON)
    advance_document: Mapped[dict | None] = mapped_column(JSON)
    cash_request: Mapped[dict | None] = mapped_column(JSON)
    cash: Mapped[dict] = mapped_column(JSON, server_default="{}")
    __tablename__ = "orders"
    __table_args__ = (UniqueConstraint("retailer_id", "request_id", "supplier_id"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    retailer_id: Mapped[int] = mapped_column(ForeignKey("businesses.id"))
    supplier_id: Mapped[int] = mapped_column(ForeignKey("businesses.id"), index=True)
    request_id: Mapped[UUID] = mapped_column(Uuid)
    request_hash: Mapped[str] = mapped_column(String(64))
    fulfilment_hash: Mapped[str | None] = mapped_column(String(64))
    status: Mapped[str] = mapped_column(String(24), default="pending")
    delivery_stage: Mapped[str] = mapped_column(String(24), default="not_dispatched")
    expected_delivery: Mapped[date | None] = mapped_column(Date)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    items: Mapped[list["OrderItem"]] = relationship(order_by="OrderItem.id")
    history: Mapped[list["OrderHistory"]] = relationship(order_by="OrderHistory.id")


class OrderItem(Base):
    __tablename__ = "order_items"
    __table_args__ = (
        UniqueConstraint("order_id", "product_id"),
        CheckConstraint("quantity > 0 AND confirmed_packs >= 0 AND confirmed_packs <= quantity",
                        name="order_item_quantities"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    order_id: Mapped[int] = mapped_column(ForeignKey("orders.id"))
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id"))
    recommendation_id: Mapped[int | None] = mapped_column(ForeignKey("reorder_recommendations.id"))
    product_name: Mapped[str] = mapped_column(String(140))
    pack_label: Mapped[str] = mapped_column(String(80))
    quantity: Mapped[int]
    confirmed_packs: Mapped[int] = mapped_column(Integer, default=0)
    list_price: Mapped[Decimal] = mapped_column(MONEY)
    unit_price: Mapped[Decimal] = mapped_column(MONEY)
    campaign_id: Mapped[int | None]
    offer_code: Mapped[str | None] = mapped_column(String(64))
    offer_label: Mapped[str | None] = mapped_column(String(100))
    offer_percent: Mapped[Decimal | None] = mapped_column(PERCENT)
    replacement: Mapped["Replacement | None"] = relationship()


class Replacement(Base):
    __tablename__ = "replacements"
    __table_args__ = (CheckConstraint("quantity > 0", name="positive_replacement_quantity"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    item_id: Mapped[int] = mapped_column(ForeignKey("order_items.id"), unique=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id"))
    product_name: Mapped[str] = mapped_column(String(140))
    pack_label: Mapped[str] = mapped_column(String(80))
    quantity: Mapped[int]
    list_price: Mapped[Decimal] = mapped_column(MONEY)
    unit_price: Mapped[Decimal] = mapped_column(MONEY)
    campaign_id: Mapped[int | None]
    offer_code: Mapped[str | None] = mapped_column(String(64))
    offer_label: Mapped[str | None] = mapped_column(String(100))
    offer_percent: Mapped[Decimal | None] = mapped_column(PERCENT)
    status: Mapped[str] = mapped_column(String(16), default="pending")


class StockAllocation(Base):
    __tablename__ = "stock_allocations"
    __table_args__ = (
        UniqueConstraint("item_id", "product_id"),
        CheckConstraint("packs > 0", name="positive_allocation"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    item_id: Mapped[int] = mapped_column(ForeignKey("order_items.id"))
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id"), index=True)
    packs: Mapped[int]
    units_per_pack: Mapped[int | None]
    allocated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class OrderHistory(Base):
    __tablename__ = "order_history"

    id: Mapped[int] = mapped_column(primary_key=True)
    order_id: Mapped[int] = mapped_column(ForeignKey("orders.id"), index=True)
    actor_id: Mapped[int] = mapped_column(ForeignKey("businesses.id"))
    actor_name: Mapped[str | None] = mapped_column(String(120))
    event: Mapped[str] = mapped_column(String(64))
    status: Mapped[str] = mapped_column(String(24))
    detail: Mapped[str | None] = mapped_column(String(400))
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

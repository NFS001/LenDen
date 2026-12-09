from sqlalchemy import Column, Integer, String, Numeric, Boolean, Date, Enum, ForeignKey
from sqlalchemy.orm import relationship
from app.config.database import Base

class SupplierProduct(Base):
    __tablename__ = "supplier_products"

    product_id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    supplier_id = Column(Integer, nullable=False)
    sku_code = Column(String(50), unique=True, nullable=False)
    product_name = Column(String(120), nullable=False)
    category = Column(String(80), nullable=True)
    base_unit_price = Column(Numeric(10, 2), nullable=False)
    wholesale_carton_price = Column(Numeric(10, 2), nullable=False)
    units_per_carton = Column(Integer, default=12)
    min_order_qty = Column(Integer, default=1)
    is_active = Column(Boolean, default=True)

    promotions = relationship("ProductPromotion", back_populates="product", cascade="all, delete-orphan")


class ProductPromotion(Base):
    __tablename__ = "product_promotions"

    promo_id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    product_id = Column(Integer, ForeignKey("supplier_products.product_id"), nullable=False)
    promo_title = Column(String(120), nullable=False)
    discount_type = Column(Enum("PERCENTAGE", "FLAT_AMOUNT", "FREE_GOODS", native_enum=False), nullable=False)
    discount_value = Column(Numeric(10, 2), nullable=False)
    min_qualifying_qty = Column(Integer, default=1)
    valid_from = Column(Date, nullable=False)
    valid_to = Column(Date, nullable=False)
    is_active = Column(Boolean, default=True)

    product = relationship("SupplierProduct", back_populates="promotions")
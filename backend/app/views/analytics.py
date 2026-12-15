from datetime import date, datetime

from pydantic import BaseModel, ConfigDict


class AnalyticsPermissionUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    granted: bool


class AnalyticsPermissionView(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    retailer_id: int
    supplier_id: int
    supplier_name: str
    granted: bool
    granted_at: datetime | None
    revoked_at: datetime | None
    updated_at: datetime


class AreaDemandBucket(BaseModel):
    area: str
    suppressed: bool
    centre: tuple[float, float] | None = None
    suppression_reason: str | None = None
    distinct_shop_count: int | None = None
    total_units_sold: int | None = None
    movement_count: int | None = None
    intensity: float | None = None
    previous_units: int | None = None
    daily: dict[date, int] = {}


class HeatmapResponse(BaseModel):
    supplier_id: int
    min_shops_threshold: int = 2
    start_date: date | None = None
    end_date: date | None = None
    areas: list[AreaDemandBucket]


class AreaProductDemand(BaseModel):
    product_id: int
    sku: str
    product_name: str
    category: str
    distinct_shop_count: int
    total_units_sold: int
    movement_count: int


class AreaProductsResponse(BaseModel):
    area: str
    suppressed: bool
    suppression_reason: str | None = None
    products: list[AreaProductDemand]


class PermittedShopSummary(BaseModel):
    retailer_id: int
    retailer_name: str
    area: str
    granted_at: datetime
    total_units_sold: int
    movement_count: int


class ShopProductSale(BaseModel):
    product_id: int
    sku: str
    product_name: str
    units_sold: int
    movement_count: int


class PermittedShopDetail(BaseModel):
    retailer_id: int
    retailer_name: str
    area: str
    granted_at: datetime
    total_units_sold: int
    products: list[ShopProductSale]

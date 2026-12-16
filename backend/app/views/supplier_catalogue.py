from datetime import datetime
from decimal import Decimal
from typing import Annotated, Literal

from app.services.neighbourhoods import DHAKA_AREAS, canonical
from pydantic import field_validator, AwareDatetime, BaseModel, ConfigDict, Field, StringConstraints


def label(length):
    return StringConstraints(strip_whitespace=True, min_length=1, max_length=length, pattern=r"^[^\x00]+$")


Positive = Annotated[int, Field(strict=True, gt=0, le=2147483647)]
Count = Annotated[int, Field(strict=True, ge=0, le=2147483647)]


StockUnit = Literal["piece", "kg", "litre"]


class ProductFields(BaseModel):
    model_config = ConfigDict(extra="forbid")
    brand_id: Positive
    sku: Annotated[str, label(64)]
    name: Annotated[str, label(140)]
    category: Annotated[str, label(80)]
    pack_label: Annotated[str, label(80)]
    units_per_pack: Positive
    unit: StockUnit = "piece"
    price_per_pack: Annotated[Decimal, Field(ge=0, max_digits=16, decimal_places=2)]
    available_packs: Count
    minimum_packs: Positive
    lead_time_days: Count
    service_area: Annotated[str, label(140)]
    active: bool = True


class ProductResult(ProductFields):
    name_bn: str | None = None
    image_path: str | None = None
    model_config = ConfigDict(from_attributes=True)
    id: int
    supplier_id: int
    offers: list["OfferManageView"] = []


class PromotionFields(BaseModel):
    target_areas: list[str] = Field(default_factory=list, max_length=12)
    starts_at: AwareDatetime | None = None

    @field_validator("target_areas")
    @classmethod
    def validate_areas(cls, values):
        areas = list(dict.fromkeys(canonical(value) for value in values))
        if any(area not in DHAKA_AREAS for area in areas):
            raise ValueError("Choose supported neighbourhoods.")
        return areas

    model_config = ConfigDict(extra="forbid")
    code: Annotated[str, label(64)]
    label: Annotated[str, label(100)]
    fixed_price: Decimal | None = Field(default=None,ge=0,max_digits=16,decimal_places=2)
    percent_off: Annotated[Decimal, Field(gt=0, le=100, max_digits=5, decimal_places=2)]
    minimum_packs: Positive
    expires_at: AwareDatetime


class OfferManageView(BaseModel):
    target_areas: list[str]
    starts_at: datetime | None
    model_config = ConfigDict(from_attributes=True)
    id: int
    code: str
    label: str
    fixed_price: Decimal | None = None
    percent_off: Decimal
    minimum_packs: int
    expires_at: datetime


class StockUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    available_packs: Count


class OrderPolicyFields(BaseModel):
    model_config = ConfigDict(extra="forbid")
    allows_pending_edits: bool
    allows_pending_cancellations: bool


ProductResult.model_rebuild()

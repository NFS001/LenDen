from decimal import Decimal
from typing import Annotated

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, StringConstraints


def label(length):
    return StringConstraints(strip_whitespace=True, min_length=1, max_length=length, pattern=r"^[^\x00]+$")


Positive = Annotated[int, Field(strict=True, gt=0, le=2147483647)]
Count = Annotated[int, Field(strict=True, ge=0, le=2147483647)]


class ProductFields(BaseModel):
    model_config = ConfigDict(extra="forbid")
    brand_id: Positive
    sku: Annotated[str, label(64)]
    name: Annotated[str, label(140)]
    category: Annotated[str, label(80)]
    pack_label: Annotated[str, label(80)]
    units_per_pack: Positive
    price_per_pack: Annotated[Decimal, Field(ge=0, max_digits=16, decimal_places=2)]
    available_packs: Count
    minimum_packs: Positive
    lead_time_days: Count
    service_area: Annotated[str, label(140)]
    active: bool = True


class ProductResult(ProductFields):
    model_config = ConfigDict(from_attributes=True)
    id: int
    supplier_id: int


class PromotionFields(BaseModel):
    model_config = ConfigDict(extra="forbid")
    code: Annotated[str, label(64)]
    label: Annotated[str, label(100)]
    percent_off: Annotated[Decimal, Field(gt=0, le=100, max_digits=5, decimal_places=2)]
    minimum_packs: Positive
    expires_at: AwareDatetime

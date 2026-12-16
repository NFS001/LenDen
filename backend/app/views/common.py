from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator


MAX_PACKS = 100_000
Id = Annotated[int, Field(strict=True, gt=0, le=2_147_483_647)]
Packs = Annotated[int, Field(strict=True, gt=0, le=MAX_PACKS)]
ConfirmedPacks = Annotated[int, Field(strict=True, ge=0, le=MAX_PACKS)]
OrderStatus = Literal[
    "pending", "accepted", "partially_fulfilled", "replacement_pending",
    "rejected", "cancelled", "delivered",
]
OrderGroup = Literal["pending", "processing", "delivered", "closed"]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid")


class FromDatabase(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class Login(Input):
    email: Annotated[str, Field(min_length=3, max_length=254)]
    password: Annotated[str, Field(min_length=1, max_length=256)]


class AccessToken(BaseModel):
    access_token: str
    token_type: Literal["bearer"] = "bearer"
    expires_in: int


class OfferView(FromDatabase):
    target_areas: list[str]
    code: str
    label: str
    fixed_price: Decimal | None = None
    percent_off: Decimal
    minimum_packs: int
    expires_at: datetime


class Reputation(BaseModel):
    business_id: int
    business_name: str
    rating: int
    flag: Literal["green","yellow","red"]
    warning: str
    categories: list[str]
    serious_receipt_warning: bool


class ProductView(BaseModel):
    retail_price: Decimal | None = None
    selling_label: str | None = None
    credit_days: int
    advance_percent: int
    name_bn: str | None = None
    image_path: str | None = None
    supplier_reputation: Reputation | None = None
    id: int
    sku: str
    name: str
    category: str
    brand_id: int
    brand: str
    supplier_id: int
    supplier: str
    pack_label: str
    units_per_pack: int
    price_per_pack: Decimal
    available_packs: int
    minimum_packs: int
    lead_time_days: int
    service_area: str
    offers: list[OfferView]


class ProductPage(BaseModel):
    items: list[ProductView]
    page: int
    page_size: int
    total: int


class OrderSelection(Input):
    expected_unit_price: Annotated[Decimal, Field(ge=0, decimal_places=2, max_digits=16)] | None = None
    product_id: Id | None = None
    recommendation_id: Id | None = None
    quantity: Packs | None = None

    @model_validator(mode="after")
    def select_one_source(self):
        if (self.product_id is None) == (self.recommendation_id is None):
            raise ValueError("Choose one product_id or one recommendation_id.")
        if self.product_id is not None and self.quantity is None:
            raise ValueError("Product selections require quantity.")
        return self


class OrderCreate(Input):
    payment_method: Literal["online","cod","advance_cod","advance_credit","credit"] | None = None
    request_id: UUID
    items: Annotated[list[OrderSelection], Field(min_length=1, max_length=100)]


class QuantityChange(Input):
    item_id: Id
    quantity: Packs


class OrderEdit(Input):
    items: Annotated[list[QuantityChange], Field(min_length=1, max_length=100)]


class ReplacementSelection(Input):
    product_id: Id
    quantity: Packs


class FulfilmentLine(Input):
    item_id: Id
    confirmed_packs: ConfirmedPacks
    replacement: ReplacementSelection | None = None


class Fulfilment(Input):
    expected_delivery: date | None = None
    items: Annotated[list[FulfilmentLine], Field(min_length=1, max_length=100)]


class ReplacementDecision(Input):
    decision: Literal["approve", "reject"]


class PriceSnapshot(FromDatabase):
    product_id: int
    product_name: str
    pack_label: str
    quantity: int
    list_price: Decimal
    unit_price: Decimal
    offer_code: str | None
    offer_label: str | None
    offer_percent: Decimal | None


class ReplacementView(PriceSnapshot):
    id: int
    status: Literal["pending", "approved", "rejected"]


class OrderItemView(PriceSnapshot):
    id: int
    recommendation_id: int | None
    confirmed_packs: int
    replacement: ReplacementView | None


class HistoryView(FromDatabase):
    event: str
    status: OrderStatus
    actor_id: int
    actor_name: str | None = None
    detail: str | None
    at: datetime


class OrderView(BaseModel):
    retailer_credit: dict | None = None
    supplier_name: str | None = None
    payment_method: str
    credit_days: int
    advance_percent: int
    retailer_name: str | None = None
    retailer_area: str | None = None
    retailer_reputation: Reputation | None = None
    supplier_reputation: Reputation | None = None
    id: int
    retailer_id: int
    supplier_id: int
    status: OrderStatus
    group: OrderGroup
    delivery_stage: Literal["not_dispatched", "on_route", "arrived", "delivered_in_inspection"]
    expected_delivery: date | None
    created_at: datetime
    allows_pending_edits: bool = False
    allows_pending_cancellations: bool = False
    requested_total: Decimal
    confirmed_total: Decimal
    items: list[OrderItemView]
    history: list[HistoryView]


class OrderPage(BaseModel):
    items: list[OrderView]
    page: int
    page_size: int
    total: int


class RecommendationView(FromDatabase):
    id: int
    product_id: int
    suggested_packs: int

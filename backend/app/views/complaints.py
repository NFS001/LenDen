from datetime import datetime
from typing import Annotated, Literal

from pydantic import Field, BaseModel, ConfigDict, StringConstraints

NonblankText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, pattern=r"^[^\x00]+$")]


class Shortage(BaseModel):
    line_id: int = Field(gt=0)
    product_id: int = Field(gt=0)
    missing: int = Field(gt=0,strict=True)


class OpenComplaint(BaseModel):
    photo: str | None = Field(default=None, min_length=1, max_length=700000)
    shortage: Shortage | None = None
    shortages: list[Shortage] = Field(default_factory=list, max_length=100)
    model_config = ConfigDict(extra="forbid")

    description: NonblankText
    order_line_id: NonblankText | None = None


class ReplyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    message: NonblankText


class ReplyView(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    reply_id: int
    complaint_id: int
    supplier_id: str
    message: str
    created_at: datetime


class DecisionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    reason: NonblankText


class RetailerDecision(DecisionRequest):
    status: Literal["resolved", "escalated"]


class DecisionView(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    status: str
    actor_role: str
    actor_id: str
    reason: str
    created_at: datetime


class ComplaintView(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    complaint_id: int
    order_id: str
    order_line_id: str | None
    supplier_id: str
    description: str
    status: str
    created_at: datetime
    replies: list[ReplyView]
    decisions: list[DecisionView]

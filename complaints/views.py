from datetime import datetime
from typing import Annotated

from pydantic import BaseModel, ConfigDict, StringConstraints

NonblankText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, pattern=r"^[^\x00]+$")]


class OpenComplaint(BaseModel):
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

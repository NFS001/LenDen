from dataclasses import dataclass


@dataclass(frozen=True)
class ComplaintOrder:
    """Order details needed to authorize and route a complaint."""

    store_id: str
    supplier_id: str
    line_ids: frozenset[str]

"""Fictional orders for local use until the team connects its order module."""

from .orders import ComplaintOrder

DEMO_ORDERS = {
    "demo-order-1": ComplaintOrder("demo-nafis", "demo-supplier", frozenset({"rice-line"})),
    "demo-order-2": ComplaintOrder("demo-other", "demo-supplier", frozenset({"oil-line"})),
}

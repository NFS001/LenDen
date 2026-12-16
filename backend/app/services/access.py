"""Capabilities for staff operating on a business account."""
from fastapi import HTTPException

RIGHTS = {
    "retailer": ("inventory", "orders", "delivery", "payments", "privacy"),
    "supplier": ("products", "pricing", "orders", "delivery", "payments", "analytics"),
}
DEFAULT = {"inventory", "products", "orders", "delivery"}


def effective(account):
    if account.represents_id is None:
        return list(RIGHTS.get(account.role, ()))
    return [key for key in RIGHTS.get(account.role, ())
            if (account.pricing_allowed if key == "pricing" else account.permissions.get(key, key in DEFAULT))]


def enforce(request, account):
    if not account.represents_id:
        return
    path = request.scope["route"].path
    writing = request.method not in ("GET", "HEAD")
    needed = None
    if "/analytics/" in path:
        needed = "privacy" if account.role == "retailer" else "analytics"
    elif any(s in path for s in ("/payments", "/cash", "/invoices", "/ledger", "/invoice", "/corrections", "/account/standing", "/reputation/me")):
        needed = "payments"
    elif "/orders" in path and not writing and not any(
        part in path for part in ("/delivery","/receipts")
    ) and not set(effective(account)).intersection({"orders","payments","delivery","inventory"}):
        needed = "orders"
    elif "/products" in path and path.startswith("/supplier"):
        needed = "products"
    elif "/inventory" in path or "/receipt" in path:
        needed = "inventory"
    elif any(s in path for s in ("/delivery", "/driver-incidents", "/drivers", "/shop-entrance", "/confirm-delivery", "/routes")):
        needed = "delivery"
    elif "/staff" in path and path.startswith("/verification") and account.verified:
        raise HTTPException(403, "Only the business owner can manage staff.")
    elif any(s in path for s in ("/replacement", "/returns", "/complaints")) or (writing and "/orders" in path):
        needed = "orders"
    elif writing and path.endswith(("/terms", "/order-policy")):
        needed = "pricing"
    if needed and needed not in effective(account):
        raise HTTPException(403, f"Staff permission required for {needed}.")

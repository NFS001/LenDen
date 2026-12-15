from sqlalchemy import select

from app.models.core import Business, StockAllocation, OrderItem
from app.models.complaints import Complaint
from app.models.delivery import DeliveryProof
from app.models.invoicing import Invoice
from app.models.ledger import Inspection
from app.models.returns import DeliveryReceipt
from app.services.standing import standing


def exception(session, order):
    if session.scalar(select(Complaint.complaint_id).where(Complaint.order_id==str(order.id),
                      Complaint.status.in_(["open","escalated","pending_verification"]))):
        return True
    return standing(session,session.get(Business,order.retailer_id))["restricted"]


def receipt_state(session, order):
    """Give the UI the same eligibility decision used by confirmation."""
    if order.delivery_stage != "delivered_in_inspection":
        return "in_transit"
    if session.scalar(select(Invoice.id).filter_by(supplier_order_id=order.id)):
        return "confirmed"
    check = session.get(Inspection, order.id)
    if check:
        return "witnessed" if check.witnessed_at else "assigned"
    if not session.get(DeliveryProof,order.id):
        return "review"
    if exception(session,order):
        return "review"
    proof = {(r["line_id"],r["product_id"]):r["units"] for r in session.get(DeliveryProof,order.id).quantities}
    allocations = session.scalars(select(StockAllocation).join(OrderItem).where(OrderItem.order_id==order.id)).all()
    if not allocations or len(allocations) != len(proof):
        return "review"
    for a in allocations:
        units = a.packs * a.units_per_pack
        if proof.get((a.item_id,a.product_id)) != units:
            return "review"
        receipt = session.scalar(select(DeliveryReceipt).filter_by(line_id=a.item_id,product_id=a.product_id))
        if receipt and receipt.units != units:
            return "review"
    return "ready"

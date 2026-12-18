"""Read-only account balances. Never post test payments to the official books."""
from decimal import Decimal

from app.core.environment import registration_mode


def refunds(invoice, order):
    returned = sum((a.refund_amount for a in invoice.adjustments), Decimal(0))
    shortage = Decimal(((order.quantity_review or {}).get("adjustment") or {}).get("refund","0"))
    return returned + shortage


def account_balance(invoice, order):
    test = sum((p.amount for p in invoice.payments if registration_mode()=="demo" and p.provider == "lenden-simulator" and
                p.is_test and p.confirmation_status == "test_confirmed" and p.reconciled_at), Decimal(0))
    if order.cash.get("matched"):
        test += Decimal(order.cash["retailer"])
    refunded = refunds(invoice,order)
    paid = invoice.paid_amount + test - refunded
    due = max(Decimal("0.00"), invoice.net_total - paid)
    status = ("overpaid" if paid > invoice.net_total else "paid" if not due
              else "partially_paid" if paid else "unpaid")
    return dict(paid_amount=paid, balance_due=due, status=status,
                extra_paid=test, refunded=refunded)

"""Account-facing balances. Sandbox receipts never enter official accounting."""
from decimal import Decimal
from sqlalchemy import select
from app.core.environment import registration_mode
from app.models.core import Order
from app.models.invoicing import Invoice
from app.services import credit_policy as policy
from app.services.ledger import financials, reputation


def projected(session, invoice):
    facts = financials(session, invoice)
    order = session.get(Order, invoice.supplier_order_id)
    test = sum((p.amount for p in invoice.payments if registration_mode()=="demo" and p.provider == "lenden-simulator" and
                p.is_test and p.confirmation_status == "test_confirmed" and p.reconciled_at), Decimal(0))
    if order.cash.get("matched"):
        test += Decimal(order.cash["retailer"])
    if not test:
        return facts
    facts["outstanding"] = max(Decimal("0.00"), facts["outstanding"] - test)
    facts["overdue_amount"] = min(facts["outstanding"], facts["overdue_amount"])
    if not facts["overdue_amount"]:
        facts["overdue_days"] = 0
        facts["status"] = "paid" if not facts["outstanding"] else "partially_paid" if test else invoice.status
    facts["simulation_paid"] = test if registration_mode()=="demo" else Decimal(0)
    facts["cash_paid"] = test if registration_mode()!="demo" else Decimal(0)
    return facts


def standing(session, business):
    now = policy.now()
    today = now.astimezone(policy.DHAKA).date()
    rep = reputation(session, business)
    if business.role != "retailer":
        return {**rep, "restricted": False, "history": []}
    rows = session.scalars(select(Invoice).where(Invoice.retailer_id == business.id)
                           .order_by(Invoice.issued_at, Invoice.id))
    score = 100
    history = []
    streak = worst = 0
    due = overdue = Decimal(0)
    upcoming = False
    for invoice in rows:
        facts = projected(session, invoice)
        due += facts["outstanding"]
        overdue += facts["overdue_amount"]
        worst = max(worst, facts["overdue_days"])
        if not invoice.due_date or not invoice.net_total:
            continue
        age = (today - invoice.due_date).days
        if facts["outstanding"] and -3 <= age <= 0:
            upcoming = True
        if age > 180:
            continue
        days = facts["overdue_days"]
        if not facts["outstanding"] and facts["historical_late"]:
            dates = [p.confirmed_at for p in invoice.payments if p.confirmed_at and
                     (not p.is_test and p.confirmation_status=="verified" or
                      p.is_test and p.reconciled_at and facts.get("simulation_paid"))]
            cash = session.get(Order,invoice.supplier_order_id).cash
            if cash.get("matched_at"):
                from datetime import datetime
                dates.append(datetime.fromisoformat(cash["matched_at"]))
            if dates:
                days = max(0,(max(dates).astimezone(policy.DHAKA).date()-invoice.due_date).days)
        if days:
            penalty = 5 if days<=3 else 10 if days<=7 else 15 if days<=14 else 25
            score -= penalty
            streak = 0
            history.append(dict(order=invoice.supplier_order_id, invoice=invoice.invoice_number, days=days, points=-penalty))
        elif not facts["outstanding"]:
            streak += 1
            if streak == 5:
                score = min(100, score+10)
                streak = 0
    if rep["serious_receipt_warning"]:
        score -= 50
    score = max(0,score)
    level = ("Excellent" if score>=90 else "Good" if score>=75 else "Caution" if score>=60
             else "High risk" if score>=40 else "Restricted")
    status = ("Critical overdue" if worst>14 else "Seriously overdue" if worst>7 else
              "Overdue" if worst else "Due soon" if upcoming else "Up to date")
    return dict(rating=score, flag=level, warning=status, restricted=worst>14 or score<40,
                due=due, overdue=overdue, streak=streak, history=history, serious=rep["serious_receipt_warning"])

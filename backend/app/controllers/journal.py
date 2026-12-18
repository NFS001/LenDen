"""Tenant-scoped business statement. Invoice activity and cash flow are independent."""
from decimal import Decimal
from fastapi import APIRouter
from sqlalchemy import select
from sqlalchemy.orm import selectinload
from app.controllers.ledger import Trader
from app.core.auth import Database
from app.core.environment import registration_mode
from app.models.core import Order, Product, Business
from app.models.invoicing import Invoice, PaymentRecord
from app.models.inventory import StockBalance, StockMovement
from app.services.standing import projected
from app.services.invoicing import money

router = APIRouter(tags=["Business ledger"])


@router.get("/ledger/business/statement")
def statement(session: Database, actor: Trader):
    retail = actor.role=="retailer"
    owner = Order.retailer_id if retail else Order.supplier_id
    partner = Order.supplier_id if retail else Order.retailer_id
    entries, cash, warnings, partners, stock = [], [], [], {}, []
    pending = dict(held=Decimal(0), cash=Decimal(0), remaining=Decimal(0))
    sign = -1 if retail else 1
    query = select(Order, Business.name, partner).join(Business,Business.id==partner).where(owner==actor.id)
    orders = {o.id:(o,name,pid) for o,name,pid in session.execute(query)}
    def add(at,kind,name,amount,flow=0,oid=None,**extra):
        entries.append(dict(at=at,kind=kind,name=name,amount=amount,flow=flow,order=oid,**extra))
    for oid,(o,name,pid) in orders.items():
        c=o.cash
        if c.get("driver") is not None or c.get("retailer") is not None:
            amount=Decimal(c.get("driver",c.get("retailer")))
            cash.append(dict(order=oid,name=name,amount=amount,driver=c.get("driver"),retailer=c.get("retailer"),
                             settled=c.get("settled",False),matched=c.get("matched",False),review=c.get("review",False)))
            if c.get("review"):
                warnings.append(dict(order=oid,reason="Cash discrepancy"))
            if c.get("matched") and (retail or c.get("settled")):
                add(c["matched_at"] if retail else c["supplier_at"],"Cash on delivery",name,amount,sign*amount,oid)
    invoices=session.scalars(select(Invoice).where(Invoice.supplier_order_id.in_(orders))
        .options(selectinload(Invoice.payments),selectinload(Invoice.items),selectinload(Invoice.adjustments)))
    invoiced = set()
    for inv in invoices:
        invoiced.add(inv.supplier_order_id)
        oid=inv.supplier_order_id
        o,name,pid=orders[oid]
        facts=projected(session,inv)
        group=partners.setdefault(pid,dict(name=name,due=0,late=0,disputed=0))
        if (o.quantity_review or {}).get("state")=="verified":
            group["flagged"]=True
        group["due"]+=facts["outstanding"]
        group["late"]+=facts["overdue_amount"]
        group["disputed"]+=facts["disputed_amount"]
        add(inv.issued_at,"Purchases" if retail else "Sales",name,inv.net_total,oid=oid,
            discount=inv.discount_amount,ref=inv.invoice_number)
        if facts["credit_due"]>0 or inv.gross_amount-inv.discount_amount!=inv.subtotal_amount:
            warnings.append(dict(order=oid,reason="Check invoice totals"))
        correction = (o.quantity_review or {}).get("adjustment") or {}
        if correction.get("refund"):
            amount = Decimal(correction["refund"])
            add(correction["refunded_at"], "Refund", name, amount, -sign*amount, oid,
                ref=correction["reference"])
        for a in inv.adjustments:
            if a.refund_amount:
                add(a.created_at,"Refund",name,a.refund_amount,-sign*a.refund_amount,oid)
    for p in session.scalars(select(PaymentRecord).where(PaymentRecord.supplier_order_id.in_(orders))):
        if p.confirmation_status!="verified" and not (registration_mode()=="demo" and p.is_test and
                p.provider=="lenden-simulator" and p.confirmation_status=="test_confirmed"):
            continue
        o,name,_=orders[p.supplier_order_id]
        if (p.retailer_id,p.supplier_id)!=(o.retailer_id,o.supplier_id):
            continue
        cash_advance = p.channel == "Cash" and p.payment_phase == "advance"
        if (p.payment_phase == "advance" and o.id not in invoiced
                and o.status not in ("cancelled", "rejected") and o.advance_document):
            pending["cash" if cash_advance else "held"] += p.amount
            pending["remaining"] += Decimal(o.advance_document["due"])
        held=not retail and not cash_advance and not p.reconciled_at and p.is_test
        add((p.reconciled_at if not retail and not cash_advance else None) or p.confirmed_at or p.created_at,
            "Held" if held else "Advance" if p.payment_phase=="advance" else "Balance payment",
            name,p.amount,0 if held else sign*p.amount,o.id,ref=p.channel)
    if retail and "inventory" in session.info.get("staff_rights",["inventory"]):
        balances={s.item_id:s for s in session.scalars(select(StockBalance).filter_by(store_id=str(actor.id)))}
        products={str(p.id):p for p in session.scalars(select(Product).where(Product.id.in_(
            [int(s.sku_id) for s in balances.values() if s.sku_id.isdecimal()])))}
        costs={}
        for m in session.scalars(select(StockMovement).where(StockMovement.item_id.in_(balances))
                                .order_by(StockMovement.movement_id)):
            s=balances[m.item_id]
            product=products.get(s.sku_id)
            name=product.name if product else s.local_name or s.sku_id
            qty=abs(m.quantity_change)
            if m.movement_type=="sale":
                amount=money(m.unit_price*qty) if m.unit_price is not None else None
                profit=money((m.unit_price-m.unit_cost)*qty) if amount is not None and m.unit_cost is not None else None
                add(m.recorded_at,"Sales",name,amount,amount or 0,qty=qty,profit=profit)
            elif m.quantity_change>0 and m.unit_cost is not None:
                costs[s.item_id]=m.unit_cost
                if m.unit_price is not None:
                    value=money(m.unit_price*qty)
                    add(m.recorded_at,"Outside purchases",name,value,-value,qty=qty)
        for s in balances.values():
            p=products.get(s.sku_id)
            cost=costs.get(s.item_id,p.price_per_pack/p.units_per_pack if p else None)
            stock.append(dict(name=p.name if p else s.local_name,qty=s.quantity,unit=s.unit,
                              value=money(cost*s.quantity) if cost is not None else None))
    return dict(pending=pending,entries=entries,partners=list(partners.values()),cash=cash,warnings=warnings,stock=stock)

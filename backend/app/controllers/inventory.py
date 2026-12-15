from datetime import datetime, timedelta, timezone
from decimal import Decimal
from math import ceil
from typing import Annotated
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Query
from sqlalchemy import and_, or_, String, cast, func, select, update
from sqlalchemy.dialects.postgresql import insert

from app.core.auth import Database, Retailer
from app.services.catalogue import PathID, visible_products
from app.models.core import Brand, Business, Order, OrderItem, Product, ReorderRecommendation, StockAllocation
from app.models.delivery import DeliveryProof
from app.models.returns import DeliveryReceipt
from app.models.inventory import ItemBarcode, StockBalance, StockMovement
from app.views.inventory import BarcodeInput, DamageRequest, PurchaseReceiptRequest, SaleRequest, StoreItemInput
from app.services.inventory import movement, validate_amount
from app.services.notifications import notify

router = APIRouter(prefix="/inventory", tags=["Retailer stock"])
Budget = Annotated[Decimal | None, Query(ge=0, max_digits=16, decimal_places=2)]


def stock(session, retailer, item_id, lock=False):
    query = select(StockBalance).filter_by(item_id=item_id, store_id=str(retailer.id))
    row = session.scalar(query.with_for_update() if lock else query)
    if row is None:
        raise HTTPException(404, "Inventory item not found")
    return row


@router.get("/deliveries")
def delivery_lines(session: Database, retailer: Retailer):
    """Each allocation is separately receivable, including approved substitutions."""
    rows = session.execute(
        select(Order.id, Business.name, OrderItem, StockAllocation, Product, DeliveryProof, DeliveryReceipt)
        .select_from(Order)
        .join(Business, Business.id == Order.supplier_id)
        .join(OrderItem, OrderItem.order_id == Order.id)
        .join(StockAllocation, StockAllocation.item_id == OrderItem.id)
        .join(Product, Product.id == StockAllocation.product_id)
        .outerjoin(DeliveryProof, DeliveryProof.order_id == Order.id)
        .outerjoin(DeliveryReceipt, and_(DeliveryReceipt.line_id == OrderItem.id,
                                         DeliveryReceipt.product_id == Product.id))
        .where(Order.retailer_id == retailer.id, or_(Order.delivery_stage == "delivered_in_inspection",
                                                    DeliveryReceipt.id.is_not(None)))
        .order_by(Order.id.desc(), OrderItem.id, Product.id)
    )
    result = []
    for order_id, supplier, line, allocation, product, proof, receipt in rows:
        allocated = allocation.packs * (allocation.units_per_pack or 0)
        delivered = next((q["units"] for q in proof.quantities
                          if q["line_id"] == line.id and q["product_id"] == product.id), 0) if proof else None
        limit = min(delivered, allocated) if delivered is not None else allocated
        if not receipt and limit <= 0:
            continue
        result.append(dict(order_id=order_id, supplier=supplier, line_id=line.id, product_id=product.id,
                           name=product.name, name_bn=product.name_bn, image_path=product.image_path,
                           unit=product.unit, delivered=delivered, limit=limit,
                           received=receipt.units if receipt else None,
                           receipt_id=receipt.id if receipt else None))
    return result


@router.get("/items")
def list_items(session: Database, retailer: Retailer):
    rows = session.execute(
        select(StockBalance, Product, Brand)
        .outerjoin(Product, cast(Product.id, String) == StockBalance.sku_id)
        .outerjoin(Brand, Brand.id == Product.brand_id)
        .where(StockBalance.store_id == str(retailer.id))
        .order_by(StockBalance.item_id)
    )
    return [
        {
            "item_id": balance.item_id,
            "product_id": balance.sku_id,
            "name": product.name if product else balance.local_name,
            "sku": product.sku if product else None,
            "pack_label": product.pack_label if product else None,
            "category": product.category if product else None,
            "brand": brand.name if brand else None,
            "brand_id": product.brand_id if product else None,
            "image_path": product.image_path if product else "/products/rice.webp" if balance.sku_id == "local-demo-rice" else None,
            "quantity": balance.quantity,
            "unit": balance.unit,
            "name_bn": product.name_bn if product else "খোলা চাল" if balance.sku_id == "local-demo-rice" else None,
        }
        for balance, product, brand in rows
    ]


@router.get("/items/{item_id}")
def read(item_id: PathID, session: Database, retailer: Retailer):
    row = stock(session, retailer, item_id)
    product = session.scalar(select(Product).where(cast(Product.id, String) == row.sku_id))
    return {"item_id": row.item_id, "product_id": row.sku_id, "name": product.name if product else row.local_name,
            "quantity": row.quantity, "unit": row.unit}


@router.get("/items/{item_id}/movements")
def movements(item_id: PathID, session: Database, retailer: Retailer, page: int = Query(1, ge=1)):
    stock(session, retailer, item_id)
    return session.scalars(select(StockMovement).filter_by(item_id=item_id)
                           .order_by(StockMovement.movement_id.desc()).offset((page - 1) * 50).limit(50)).all()


def reduce(session, retailer, item_id, qty, kind):
    row = stock(session, retailer, item_id, lock=True)
    entry = movement(session, row, -qty, kind)
    result = {"item_id": item_id, "movement_id": entry.movement_id, "unit": row.unit, "quantity_remaining": row.quantity,
              "quantity_sold" if kind == "sale" else "quantity_damaged": qty}
    session.commit()
    return result


@router.post("/items", status_code=201)
def create_local_item(data: StoreItemInput, session: Database, retailer: Retailer):
    row = StockBalance(store_id=str(retailer.id), sku_id=f"local-{uuid4()}", local_name=data.name, unit=data.unit, quantity=0)
    session.add(row)
    session.flush()
    result = {"item_id": row.item_id, "name": row.local_name, "quantity": row.quantity, "unit": row.unit}
    session.commit()
    return result


@router.post("/items/{item_id}/external-purchases", status_code=201)
def receive_external(item_id: PathID, data: PurchaseReceiptRequest, session: Database, retailer: Retailer):
    row = stock(session, retailer, item_id, lock=True)
    entry = movement(session, row, data.quantity, "purchase_received")
    result = {"movement_id": entry.movement_id, "unit": row.unit, "quantity_remaining": row.quantity}
    session.commit()
    return result


@router.get("/items/{item_id}/barcodes")
def list_item_barcodes(item_id: PathID, session: Database, retailer: Retailer):
    stock(session, retailer, item_id)
    rows = session.scalars(
        select(ItemBarcode)
        .where(ItemBarcode.store_id == str(retailer.id), ItemBarcode.item_id == item_id)
        .order_by(ItemBarcode.barcode)
    ).all()
    return [{"barcode": row.barcode, "units": row.units} for row in rows]


@router.put("/items/{item_id}/barcodes")
def assign_barcode(item_id: PathID, data: BarcodeInput, session: Database, retailer: Retailer):
    row = stock(session, retailer, item_id, lock=True)
    validate_amount(row, data.units)
    session.execute(insert(ItemBarcode).values(store_id=row.store_id, item_id=item_id, **data.model_dump())
                    .on_conflict_do_nothing())
    saved = session.get(ItemBarcode, (row.store_id, data.barcode))
    if saved.item_id != item_id or saved.units != data.units:
        raise HTTPException(409, "This barcode already identifies another item or pack size.")
    session.commit()
    return {"item_id": item_id, "units": data.units}


@router.delete("/items/{item_id}/barcodes/{barcode}", status_code=204)
def remove_barcode(item_id: PathID, barcode: str, session: Database, retailer: Retailer):
    stock(session, retailer, item_id, lock=True)
    saved = session.get(ItemBarcode, (str(retailer.id), barcode))
    if saved is None or saved.item_id != item_id:
        raise HTTPException(404, "Barcode not found for this item.")
    session.delete(saved)
    session.commit()
    return None


@router.get("/barcode")
def lookup_barcode(barcode: str, session: Database, retailer: Retailer):
    saved = session.get(ItemBarcode, (str(retailer.id), barcode))
    if saved is None:
        raise HTTPException(404, "Unknown barcode for this shop.")
    balance = stock(session, retailer, saved.item_id)
    product = session.scalar(select(Product).where(cast(Product.id, String) == balance.sku_id))
    return {
        "item_id": saved.item_id,
        "units": saved.units,
        "name": product.name if product else balance.local_name,
        "quantity": balance.quantity,
        "unit": balance.unit,
    }


@router.post("/items/{item_id}/sales", status_code=201)
def sell(item_id: PathID, data: SaleRequest, session: Database, retailer: Retailer):
    return reduce(session, retailer, item_id, data.quantity, "sale")


@router.post("/items/{item_id}/damage", status_code=201)
def damage(item_id: PathID, data: DamageRequest, session: Database, retailer: Retailer):
    return reduce(session, retailer, item_id, data.quantity, "damaged")


def alerts(session, retailer, budget):
    now = datetime.now(timezone.utc)
    cutoff = (now - timedelta(days=29)).replace(hour=0, minute=0, second=0, microsecond=0)
    sales = select(StockMovement.item_id,
                   func.sum(-StockMovement.quantity_change).label("units")).where(
        StockMovement.movement_type == "sale", StockMovement.recorded_at.between(cutoff, now)
    ).group_by(StockMovement.item_id).subquery()
    first = select(StockMovement.item_id, func.min(StockMovement.recorded_at).label("started")
                   ).group_by(StockMovement.item_id).subquery()
    rows = session.execute(visible_products().add_columns(StockBalance, sales.c.units, first.c.started)
        .join(StockBalance, cast(Product.id, String) == StockBalance.sku_id)
        .outerjoin(sales, sales.c.item_id == StockBalance.item_id)
        .outerjoin(first, first.c.item_id == StockBalance.item_id)
        .where(StockBalance.store_id == str(retailer.id)))
    candidates = []
    for product, balance, sold, started in rows:
        days = min(30, (now.date() - started.astimezone(timezone.utc).date()).days + 1) if started else 1
        rate = Decimal(sold or 0) / max(1, days)
        scale = 1 if balance.unit == "piece" else 1000
        if balance.quantity > Decimal(ceil(rate * product.lead_time_days * scale)) / scale:
            continue
        gap = Decimal(ceil(rate * (product.lead_time_days + 7) * scale)) / scale - balance.quantity
        desired = max(product.minimum_packs, ceil(Decimal(gap) / product.units_per_pack)) if sold else 0
        coverage = Decimal(balance.quantity) / rate if rate else Decimal("Infinity")
        candidates.append((coverage, product.id, product, balance, sold or 0, days, desired))
    result = []
    remaining = budget
    for _, _, product, balance, sold, days, desired in sorted(candidates):
        packs = min(desired, product.available_packs, 100000)
        if remaining is not None and product.price_per_pack:
            packs = min(packs, int(remaining // product.price_per_pack))
        if packs < product.minimum_packs:
            packs = 0
        cost = packs * product.price_per_pack
        if remaining is not None:
            remaining -= cost
        reason = ("No recorded sales in the observation window. Review manually." if not sold else
                  f"{sold:g} {balance.unit} sold in {days} days. Stock covers at most the supplier lead time. "
                  f"Target includes 7 additional days. Need {desired} packs before supply and budget limits.")
        result.append(dict(item_id=balance.item_id, product_id=product.id, unit=balance.unit, stock_units=balance.quantity,
                           sales_units=sold, observation_days=days, lead_days=product.lead_time_days,
                           units_per_pack=product.units_per_pack, minimum_packs=product.minimum_packs,
                           available_packs=product.available_packs, desired_packs=desired, suggested_packs=packs,
                           estimated_cost=cost, explanation=reason))
    return result


@router.get("/reorder-alerts")
def reorder(session: Database, retailer: Retailer, budget: Budget = None):
    return alerts(session, retailer, budget)


@router.post("/reorder-alerts/publish")
def publish(session: Database, retailer: Retailer, budget: Budget = None):
    session.execute(select(Business.id).where(Business.id == retailer.id).with_for_update())
    suggestions = alerts(session, retailer, budget)
    session.execute(update(ReorderRecommendation).where(
        ReorderRecommendation.retailer_id == retailer.id).values(active=False))
    for row in suggestions:
        if row["suggested_packs"]:
            query = insert(ReorderRecommendation).values(retailer_id=retailer.id, product_id=row["product_id"],
                                                         suggested_packs=row["suggested_packs"], active=True)
            session.execute(query.on_conflict_do_update(index_elements=["retailer_id", "product_id"],
                set_={"suggested_packs": row["suggested_packs"], "active": True}))
    suggested_count = sum(1 for row in suggestions if row["suggested_packs"])
    if suggested_count:
        notify(
            session,
            business_id=retailer.id,
            category="reorder_alert",
            title="Reorder alerts published",
            body=f"{suggested_count} product(s) recommended for restocking.",
            link="/inventory",
            related_type="reorder_recommendation",
            related_id=retailer.id,
        )
    session.commit()
    return suggestions

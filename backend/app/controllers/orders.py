from fastapi import APIRouter

from app.core.auth import Database, Retailer, Supplier
from app.services.catalogue import PageNumber, PageSize, PathID
from app.services.fulfilment import decide_replacement, fulfil_order
from app.services.orders import cancel_order, create_orders, edit_order, list_orders, order_view, owned_order
from app.models.core import ReorderRecommendation
from app.views.common import (
    Fulfilment, OrderCreate, OrderEdit, OrderGroup, OrderPage, OrderView,
    RecommendationView, ReplacementDecision,
)
from sqlalchemy import select

retailer_router = APIRouter(prefix="/retailer", tags=["Retailer orders"])
supplier_router = APIRouter(prefix="/supplier", tags=["Supplier fulfilment"])


@retailer_router.get("/recommendations", response_model=list[RecommendationView])
def recommendations(session: Database, retailer: Retailer):
    return list(session.scalars(select(ReorderRecommendation).where(
        ReorderRecommendation.retailer_id == retailer.id,
        ReorderRecommendation.active.is_(True),
    ).order_by(ReorderRecommendation.id)))


@retailer_router.post("/orders", response_model=list[OrderView], status_code=201)
def place_order(data: OrderCreate, session: Database, retailer: Retailer):
    orders = create_orders(session, retailer, data)
    response = [order_view(order, session) for order in orders]
    session.commit()
    return response


@retailer_router.get("/orders", response_model=OrderPage)
def retailer_orders(session: Database, retailer: Retailer,
                    group: OrderGroup | None = None, page: PageNumber = 1, page_size: PageSize = 20):
    return list_orders(session, retailer, group, page, page_size)


@retailer_router.get("/orders/{order_id}", response_model=OrderView)
def retailer_order(order_id: PathID, session: Database, retailer: Retailer):
    return order_view(owned_order(session, retailer, order_id), session)


@retailer_router.patch("/orders/{order_id}", response_model=OrderView)
def change_quantities(order_id: PathID, data: OrderEdit, session: Database, retailer: Retailer):
    order = owned_order(session, retailer, order_id, lock=True)
    edit_order(session, retailer, order, data.items)
    response = order_view(order, session)
    session.commit()
    return response


@retailer_router.post("/orders/{order_id}/cancel", response_model=OrderView)
def cancel(order_id: PathID, session: Database, retailer: Retailer):
    order = owned_order(session, retailer, order_id, lock=True)
    cancel_order(session, retailer, order)
    response = order_view(order, session)
    session.commit()
    return response


@retailer_router.post("/orders/{order_id}/replacements/{replacement_id}/decision", response_model=OrderView)
def replacement_decision(order_id: PathID, replacement_id: PathID, data: ReplacementDecision,
                         session: Database, retailer: Retailer):
    order = owned_order(session, retailer, order_id, lock=True)
    decide_replacement(session, retailer, order, replacement_id, data.decision)
    response = order_view(order, session)
    session.commit()
    return response


@supplier_router.get("/orders", response_model=OrderPage)
def supplier_orders(session: Database, supplier: Supplier,
                    group: OrderGroup | None = None, page: PageNumber = 1, page_size: PageSize = 20):
    return list_orders(session, supplier, group, page, page_size)


@supplier_router.get("/orders/{order_id}", response_model=OrderView)
def supplier_order(order_id: PathID, session: Database, supplier: Supplier):
    return order_view(owned_order(session, supplier, order_id), session)


@supplier_router.post("/orders/{order_id}/fulfilment", response_model=OrderView)
def fulfil(order_id: PathID, data: Fulfilment, session: Database, supplier: Supplier):
    order = owned_order(session, supplier, order_id, lock=True)
    fulfil_order(session, supplier, order, data)
    response = order_view(order, session)
    session.commit()
    return response

from datetime import date
from typing import Annotated

from fastapi import APIRouter, Path, Query

from app.core.auth import Database, Retailer, Supplier
from app.services import analytics as service
from app.services.catalogue import PathID
from app.views.analytics import (
    AnalyticsPermissionUpdate,
    AnalyticsPermissionView,
    AreaProductsResponse,
    HeatmapResponse,
    PermittedShopDetail,
    PermittedShopSummary,
)

router = APIRouter(tags=["Sales heatmap and area demand"])

StartDate = Annotated[date | None, Query()]
EndDate = Annotated[date | None, Query()]
ProductFilter = Annotated[int | None, Query(gt=0, le=2_147_483_647)]
BrandFilter = Annotated[int | None, Query(gt=0, le=2_147_483_647)]
CategoryFilter = Annotated[str | None, Query(max_length=80)]
AreaName = Annotated[str, Path(min_length=1, max_length=100)]


@router.get("/locations/neighbourhoods")
def neighbourhoods():
    from app.services.neighbourhoods import DHAKA_AREAS
    return DHAKA_AREAS


@router.get("/retailer/analytics/permissions", response_model=list[AnalyticsPermissionView])
def list_permissions(session: Database, retailer: Retailer):
    return service.list_permissions(session, retailer)


@router.put("/retailer/analytics/permissions/{supplier_id}", response_model=AnalyticsPermissionView)
def update_permission(
    supplier_id: PathID,
    data: AnalyticsPermissionUpdate,
    session: Database,
    retailer: Retailer,
):
    return service.set_permission(session, retailer, supplier_id, data.granted)


@router.get("/supplier/analytics/heatmap", response_model=HeatmapResponse)
def demand_heatmap(
    session: Database,
    supplier: Supplier,
    start_date: StartDate = None,
    end_date: EndDate = None,
    product_id: ProductFilter = None,
    brand_id: BrandFilter = None,
    category: CategoryFilter = None,
):
    return service.heatmap(
        session, supplier, start_date, end_date, product_id, brand_id, category
    )


@router.get("/supplier/analytics/heatmap/{area}/products", response_model=AreaProductsResponse)
def demand_by_area(
    area: AreaName,
    session: Database,
    supplier: Supplier,
    start_date: StartDate = None,
    end_date: EndDate = None,
    product_id: ProductFilter = None,
    brand_id: BrandFilter = None,
    category: CategoryFilter = None,
):
    return service.area_products(
        session, supplier, area, start_date, end_date, product_id, brand_id, category
    )


@router.get("/supplier/analytics/shops", response_model=list[PermittedShopSummary])
def list_shops(session: Database, supplier: Supplier):
    return service.permitted_shops(session, supplier)


@router.get("/supplier/analytics/shops/{retailer_id}", response_model=PermittedShopDetail)
def shop_detail(retailer_id: PathID, session: Database, supplier: Supplier):
    return service.permitted_shop_detail(session, supplier, retailer_id)


@router.get("/supplier/analytics/campaigns/{offer_id}")
def campaign_performance(offer_id: PathID, session: Database, supplier: Supplier):
    from app.services.campaigns import campaign_report
    return campaign_report(session, supplier, offer_id)

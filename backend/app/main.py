import asyncio
from contextlib import asynccontextmanager
import logging

from pathlib import Path
from fastapi.staticfiles import StaticFiles
from fastapi import FastAPI, HTTPException, Request
from app.core.auth import Database
from app.core.environment import registration_mode
from app.controllers.verification import Admin
import os
from sqlalchemy.orm import Session
from app.core import db
from app.services.identity import expire_receipts
from app.services.activity import sweep_activity
from app.controllers.quantity_reviews import router as quantity_router
from app.controllers.activity import router as activity_router
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from app.controllers.demo_payments import router as demo_payment_router
from app.controllers.purchases import router as purchases_router
from app.controllers.profile import router as profile_router
from app.controllers.analytics import router as analytics_router
from app.controllers.auth import router as auth_router
from app.controllers.catalogue import router as catalogue_router
from app.controllers.complaints import (
    decision_router,
    retailer_complaints_router,
    supplier_complaints_router,
)
from app.controllers.fleet import router as fleet_router
from app.controllers.delivery import router as delivery_router
from app.controllers.ledger import router as ledger_router
from app.controllers.inventory import router as inventory_router
from app.controllers.invoicing import router as invoicing_router
from app.controllers.orders import retailer_router, supplier_router
from app.controllers.returns import router as returns_router
from app.controllers.routing import location_router, router as routing_router
from app.controllers.supplier_catalogue import router as supplier_catalogue_router
from app.controllers.verification import admin_router, registration_router, verification_router

def sweep_receipts():
    with Session(db.get_engine()) as session, session.begin():
        expire_receipts(session)
    with Session(db.get_engine()) as session, session.begin():
        sweep_activity(session)


@asynccontextmanager
async def lifespan(app):
    stopped = asyncio.Event()

    async def sweep_until_stopped():
        while not stopped.is_set():
            try:
                await asyncio.to_thread(sweep_receipts)
            except Exception:
                logging.getLogger(__name__).exception("Scheduled receipt or activity check failed. Retrying in one minute.")
            try:
                await asyncio.wait_for(stopped.wait(), timeout=60)
            except TimeoutError:
                continue

    worker = asyncio.create_task(sweep_until_stopped())
    try:
        yield
    finally:
        stopped.set()
        await worker


app = FastAPI(title="LenDen", version="0.1.0", lifespan=lifespan)
app.mount("/market-logos", StaticFiles(directory=Path(__file__).parent/"market_logos"))
app.include_router(auth_router)
app.include_router(activity_router)
app.include_router(profile_router)
app.include_router(registration_router)
app.include_router(verification_router)
app.include_router(admin_router)
app.include_router(catalogue_router)
app.include_router(retailer_router)
app.include_router(supplier_router)
app.include_router(inventory_router)
app.include_router(returns_router)
app.include_router(retailer_complaints_router)
app.include_router(supplier_complaints_router)
app.include_router(decision_router)
app.include_router(supplier_catalogue_router)
app.include_router(location_router)
app.include_router(routing_router)
app.include_router(fleet_router)
app.include_router(delivery_router)
app.include_router(quantity_router)
app.include_router(purchases_router)
app.include_router(ledger_router)
app.include_router(demo_payment_router)
app.include_router(analytics_router)
app.include_router(invoicing_router)


@app.exception_handler(RequestValidationError)
async def validation_error(request: Request, exc: RequestValidationError):
    # Keep supplied values (especially passwords) out of validation responses.
    detail = [{key: error[key] for key in ("loc", "msg", "type")} for error in exc.errors()]
    return JSONResponse(status_code=422, content={"detail": detail})


@app.get("/health", tags=["Health"])
def health():
    return {"status": "ok"}

@app.post("/admin/demo/reset", tags=["Demo"])
def reset_demo(session: Database, admin: Admin):
    if registration_mode() != "demo":
        raise HTTPException(404, "Demo tools are unavailable.")
    password = os.environ.get("DEMO_PASSWORD", "")
    if not 12 <= len(password) <= 256:
        raise HTTPException(503, "Demo seed configuration is missing.")
    if os.getenv("LENDEN_CATALOGUE") == "market":
        raise HTTPException(404, "Unavailable")
    from scripts.seed import seed_demo
    seed_demo(session, password, reset_by=admin)
    session.commit()
    return {"restored": True}

from app.controllers import recovery, journal
app.include_router(recovery.router)
app.include_router(journal.router)

from app.controllers import chat
app.include_router(chat.router)

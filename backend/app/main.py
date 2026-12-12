from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from app.controllers.analytics import router as analytics_router
from app.controllers.auth import router as auth_router
from app.controllers.catalogue import router as catalogue_router
from app.controllers.complaints import (
    decision_router,
    retailer_complaints_router,
    supplier_complaints_router,
)
from app.controllers.delivery import router as delivery_router
from app.controllers.ledger import router as ledger_router
from app.controllers.inventory import router as inventory_router
from app.controllers.invoicing import router as invoicing_router
from app.controllers.orders import retailer_router, supplier_router
from app.controllers.returns import router as returns_router
from app.controllers.routing import router as routing_router
from app.controllers.supplier_catalogue import router as supplier_catalogue_router
from app.controllers.verification import admin_router, registration_router, verification_router

app = FastAPI(title="LenDen", version="0.1.0")
app.include_router(auth_router)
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
app.include_router(routing_router)
app.include_router(delivery_router)
app.include_router(ledger_router)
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

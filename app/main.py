from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from app.auth import router as auth_router
from app.delivery import router as delivery_router
from app.nafis import install
from app.routing import router as routing_router
from app.supplier_catalogue import router as supplier_catalogue_router
from app.catalogue import router as catalogue_router
from app.order_routes import retailer_router, supplier_router

from app.verification import admin_router, registration_router, verification_router

app = FastAPI(title="LenDen", version="0.1.0")
app.include_router(auth_router)
app.include_router(registration_router)
app.include_router(verification_router)
app.include_router(admin_router)
app.include_router(catalogue_router)
app.include_router(retailer_router)
app.include_router(supplier_router)
install(app)
app.include_router(supplier_catalogue_router)
app.include_router(routing_router)
app.include_router(delivery_router)


@app.exception_handler(RequestValidationError)
async def validation_error(request: Request, exc: RequestValidationError):
    # Keep supplied values (especially passwords) out of validation responses.
    detail = [{key: error[key] for key in ("loc", "msg", "type")} for error in exc.errors()]
    return JSONResponse(status_code=422, content={"detail": detail})


@app.get("/health", tags=["Health"])
def health():
    return {"status": "ok"}

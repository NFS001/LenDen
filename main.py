from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from app.config.database import Base, engine
from app.models import pricing_model, route_model  # Ensures models register before table creation
from app.routes.pricing_routes import router as pricing_router
from app.routes.route_routes import router as route_router

# Automatically creates all 4 PostgreSQL tables in Neon on startup
Base.metadata.create_all(bind=engine)

app = FastAPI(title="B2B FMCG Backend - Pricing & Intelligent Routing")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(pricing_router)
app.include_router(route_router)

@app.get("/")
def health_check():
    return {"status": "running", "database": "Neon PostgreSQL", "docs": "/docs"}
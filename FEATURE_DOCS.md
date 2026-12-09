# Backend Integration Guide (Pricing & Intelligent Route Planning)

## Stack & Database
- **Framework:** FastAPI (Python MVC Architecture)
- **Database:** Neon (Serverless PostgreSQL) via SQLAlchemy ORM
- **Setup:**
  1. Add `DATABASE_URL` (Neon PostgreSQL URI) to `.env`.
  2. Install dependencies: `pip install -r requirements.txt`
  3. Start server: `uvicorn main:app --reload --port 8000`
  4. Tables (`supplier_products`, `product_promotions`, `delivery_routes`, `route_stops`) auto-create on startup.

## Merging Into Shared App
Import and mount both isolated routers in root `main.py`:
```python
from app.routes.pricing_routes import router as pricing_router
from app.routes.route_routes import router as route_router

app.include_router(pricing_router)
app.include_router(route_router)
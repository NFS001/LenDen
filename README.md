# LenDen

**LenDen** is a multi-supplier B2B grocery procurement and stock intelligence platform for independent retailers in Bangladesh. This repository covers **Module 1** (Onboarding, Store Inventory, Catalogue, Procurement, Supplier Products/Promotions) and **Module 2** (Order Fulfilment, Route Planning, Driver ID/OTP Dispatch & Proof of Delivery, Complaints, and Returns).

## Run the isolated demo

From the repository root in PowerShell, set local demo credentials. Keep the same database password when restarting this demo volume. Use URL-safe characters in the database password.

```powershell
$env:LENDEN_DEMO_DB_PASSWORD = [guid]::NewGuid().ToString('N')
$env:LENDEN_DEMO_SECRET = [guid]::NewGuid().ToString('N')
$env:LENDEN_DEMO_PASSWORD = Read-Host 'Choose a demo login password (12–256 characters)'
docker compose -f compose.demo.yaml up --build -d
cd frontend
npm ci
npm run dev
```

Open the Vite address and choose **Demo registration** to start with a fictional identity. Test an outage, a mismatch and a successful retry. Use **Demo code**, upload a fictional licence, and submit. Seeded logins include `retailer-a@demo.lenden.invalid`, `retailer-b@demo.lenden.invalid`, `supplier-a@demo.lenden.invalid`, and `supplier-b@demo.lenden.invalid`. The demo admin login is `admin@example.com`. Each uses `$env:LENDEN_DEMO_PASSWORD`. Stop the backend with `docker compose -f compose.demo.yaml stop` from the root.

The demo compose file runs migrations and seeds its own PostgreSQL database. The API exposes the OpenAPI contract at `/openapi.json` and interactive endpoints at `/docs`. Configure `OSRM_BASE_URL` on the API to use a road-time matrix. When unavailable, the interface labels the distance-based estimate. See [spec.md](spec.md) for feature readiness and [decision.md](decision.md) for the design history.

## Project structure

```text
LenDen/
├── backend/                     # FastAPI + SQLAlchemy + Alembic (MVC)
│   ├── app/
│   │   ├── main.py              # FastAPI entrypoint (app.main:app)
│   │   ├── core/                # Database connection & JWT/Argon2 auth dependencies
│   │   ├── models/              # SQLAlchemy ORM models
│   │   ├── views/               # Pydantic request & response schemas
│   │   ├── controllers/         # FastAPI route handlers (Features 1–10)
│   │   └── services/            # Domain & business logic
│   ├── migrations/              # Unified Alembic migrations (head: delivery_proof_0004)
│   ├── scripts/                 # Seed & local test runner scripts
│   ├── tests/                   # Pytest integration suite
│   ├── alembic.ini
│   ├── Dockerfile
│   ├── requirements.txt
│   ├── requirements-dev.txt
│   └── .env.example
├── frontend/                    # React + TypeScript + Tailwind CSS (Vite)
│   ├── src/
│   │   ├── api.ts               # Typed API client (/api proxy)
│   │   ├── App.tsx              # Role-based navigation & verification lock
│   │   └── components/          # UI tabs for Features 1–10
│   └── vite.config.ts
├── compose.yaml                 # Docker Compose configuration
├── INTEGRATION_NOTES.md
└── reports/
```

## Features Covered (Modules 1 & 2)

| Module | Feature | Role(s) |
| --- | --- | --- |
| M1 — F1 | Business registration, phone OTP, document upload/removal & admin review | Retailer, Supplier, Admin |
| M1 — F2 | Store inventory, sales/damage tracking, reorder suggestions & physical receipts | Retailer |
| M1 — F3 | Unified multi-supplier brand catalogue with search, category & availability filters | Retailer |
| M1 — F4 | Cart & recommendation ordering, pending edits/cancellations & replacement decisions | Retailer |
| M1 — F5 | Supplier product creation/editing & conditional percentage promotions | Supplier |
| M2 — F6 | Order fulfilment, confirmed pack allocation & replacement proposals | Supplier |
| M2 — F7 | Area/date order grouping, route optimization, sequence adjustment & vehicle capacity | Supplier |
| M2 — F8 | Driver ID + 6-digit OTP login, delivery stage updates, proof of delivery & tracking | Supplier, Driver, Retailer |
| M2 — F9 | Complaint submission, supplier replies & admin escalation/resolution | Retailer, Supplier, Admin |
| M2 — F10 | Return/replacement requests, supplier approval, handover & settlement | Retailer, Supplier |

## Run Locally on Windows (PowerShell)

### 1. Backend (`backend/`)

Configure `backend/.env` from `backend/.env.example` with your PostgreSQL `DATABASE_URL` and secrets (`APP_SECRET` ≥ 32 characters). Set `LENDEN_ENV=demo` only for a dedicated fictional-data database. Production registration requires live identity and SMS integrations.

```powershell
cd backend
if (!(Test-Path .venv\Scripts\python.exe)) { python -m venv .venv }
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
if (!(Test-Path .env)) { Copy-Item .env.example .env }
```

Apply migrations, optionally seed demo data, and start the API server on port `8020`:

```powershell
.\.venv\Scripts\python.exe -m alembic upgrade head
.\.venv\Scripts\python.exe -m scripts.seed
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8020
```

Swagger UI is available at `http://127.0.0.1:8020/docs`.

### 2. Frontend (`frontend/`)

In a second PowerShell terminal:

```powershell
cd frontend
npm install
npm run dev
```

Open **`http://127.0.0.1:5173/`** in your browser. Vite proxies `/api/*` requests to `http://127.0.0.1:8020` (configured in `frontend/vite.config.ts`).

To build the production bundle:

```powershell
cd frontend
npm run build
```

## Docker

With Docker Compose installed and `backend/.env` configured:

```powershell
docker compose build
docker compose run --rm api python -m alembic upgrade head
docker compose run --rm api python -m scripts.seed
docker compose up api
```

Compose publishes the backend API on `http://127.0.0.1:8020`.

## Running Backend Tests

Tests require a dedicated loopback PostgreSQL database whose name starts with `lenden_test`:

```powershell
cd backend
$env:LENDEN_TEST_DATABASE_URL = 'postgresql://TEST_USER:TEST_PASSWORD@127.0.0.1:5432/lenden_test'
.\.venv\Scripts\python.exe -m pytest -q
Remove-Item Env:LENDEN_TEST_DATABASE_URL
```

Each test creates an isolated temporary schema, runs Alembic migrations + seeds, and drops only that schema afterward.

## Order, Stock & Delivery Rules

- Quantities count whole **packs** (`units_per_pack` converts packs to retail units on physical receipt).
- Checkout applies the best active percentage promotion meeting `minimum_packs`, rounding unit prices to two decimals before multiplication and snapshotting product details onto order items.
- Stock allocation occurs when the supplier confirms packs (or when the retailer approves a proposed replacement), protected by PostgreSQL row locks and recorded in `stock_allocations`.
- Unverified retailer and supplier accounts are blocked from operational endpoints until phone verification, required documents, and verification approval are completed.
- **Delivery workflow:** Suppliers accept orders (F6) → group eligible orders by area & date into a delivery plan (F7) → issue a 24-hour **Delivery Plan ID + 6-digit OTP** → drivers sign in via `/driver/login`, update `on_route` → `arrived`, and submit proof of delivery (F8).
- **Integration hooks:** Delivery proof calls `record_delivery_stage` in `app/services/fulfilment.py` with a locked order loaded via `owned_order(..., lock=True)` in `app/services/orders.py`.

# LenDen

**LenDen** is a multi-supplier B2B grocery procurement and stock intelligence platform for independent retailers in Bangladesh. This repository covers **Module 1** (Onboarding, Store Inventory, Catalogue, Procurement, Supplier Products/Promotions) and **Module 2** (Order Fulfilment, Route Planning, Driver ID/OTP Dispatch & Proof of Delivery, Complaints, and Returns).

## Module 3 backend on this branch

Feature 12 connects the credit ledger to independent delivery inspections, the existing complaint workflow, and the team's Feature 14 invoice and payment tables. Supplier orders and the retailer catalogue carry current reputation summaries. Feature 13 analytics is included from the same backend dependency branch.

This branch builds on [the team integration commit](https://github.com/NFS001/LenDen/commit/d8224336d3c09ea10fd20c9a048f22c229fcb2ac) and imports the backend dependencies and shared contract from [the Feature 13/14 commit](https://github.com/NFS001/LenDen/commit/bb38bbfc5b3833d4a42a14f45ca60ae3f662d37f).

The demo supports one shipment per supplier order. Delivery-agent presence is recorded through an authenticated attestation. An administrator can record a verified manual payment. Live Feature 11 gateway settlement is unavailable. Ledger reads evaluate overdue balances, and the optional reconciliation command persists incidents. No unattended scheduler is installed. Neon deployment and Docker execution remain unverified.

## Project Structure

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
│   ├── migrations/              # Unified Alembic migrations (head: ledger_0007)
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

The Module 3 launcher starts a private loopback PostgreSQL cluster on port 55583. It verifies the data directory and selects separate demo and test databases. Install Python 3.11 and PostgreSQL 18. If PostgreSQL is outside its standard Windows location, set `LENDEN_PG_BIN` to its installed `bin` directory.

```powershell
cd backend
if (!(Test-Path .venv\Scripts\python.exe)) { py -3.11 -m venv .venv }
$py = '.\.venv\Scripts\python.exe'
& $py -m pip install -r requirements-dev.txt
if (!(Test-Path .env)) { Copy-Item .env.example .env }
```

On a fresh installation, set a private `APP_SECRET` of at least 32 random characters and a `DEMO_PASSWORD` of 12–256 characters in the ignored `backend/.env`. Keep existing values on a prepared installation. From the same PowerShell, apply the migrations, seed the fictional orders and start the API.

```powershell
& $py -m scripts.local_credit alembic upgrade head
& $py -m scripts.local_credit scripts.seed
& $py -m scripts.local_credit scripts.seed_credit
& $py -m scripts.local_credit uvicorn app.main:app --host 127.0.0.1 --port 8020
```

Open Swagger at `http://127.0.0.1:8020/docs`. Call `POST /auth/login` as `credit-slow@demo.lenden.invalid` with your private demo password. Select **Authorize** with the returned token, then call `GET /ledger?overdue=true` and `GET /reputation/me` to see the overdue invoices and yellow warning. The seed prints order IDs for the other scenarios. The [verification report, section 14](reports/MODULE_3_TEST_REPORT.md#14-demonstration-guide) includes the actors and requests for inspection, payment, serious refusal and correction.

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
.\.venv\Scripts\python.exe -m scripts.local_credit pytest -q
```

Each test creates an isolated temporary schema, runs Alembic migrations + seeds, and drops only that schema afterward.

To replay the real HTTP credit workflow alone, use `.\.venv\Scripts\python.exe -m scripts.local_credit pytest -q tests/test_credit_http.py`. To reconcile overdue incidents on the private demo database, use `.\.venv\Scripts\python.exe -m scripts.local_credit scripts.reconcile_overdue`.

## Order, Stock & Delivery Rules

- Quantities count whole **packs** (`units_per_pack` converts packs to retail units on physical receipt).
- Checkout applies the best active percentage promotion meeting `minimum_packs`, rounding unit prices to two decimals before multiplication and snapshotting product details onto order items.
- Stock allocation occurs when the supplier confirms packs (or when the retailer approves a proposed replacement), protected by PostgreSQL row locks and recorded in `stock_allocations`.
- Unverified retailer and supplier accounts are blocked from operational endpoints until phone verification, required documents, and verification approval are completed.
- **Delivery workflow:** Suppliers accept orders (F6) → group eligible orders by area & date into a delivery plan (F7) → issue a 24-hour **Delivery Plan ID + 6-digit OTP** → drivers sign in via `/driver/login`, update `on_route` → `arrived`, and submit proof of delivery (F8).
- **Integration hooks:** Delivery proof calls `record_delivery_stage` in `app/services/fulfilment.py` with a locked order loaded via `owned_order(..., lock=True)` in `app/services/orders.py`.

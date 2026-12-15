# LenDen

**LenDen** is a multi-supplier B2B grocery procurement and stock intelligence platform for independent retailers in Bangladesh. This repository covers **Module 1** (Onboarding, Store Inventory, Catalogue, Procurement, Supplier Products/Promotions) and **Module 2** (Order Fulfilment, Route Planning, Driver Accounts and Dispatch & Proof of Delivery, Complaints, and Returns). **Module 3** adds simulated payments, the credit ledger, sales analytics and invoicing.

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

Sign in manually with the password from `LENDEN_DEMO_PASSWORD`. Rahman General Store uses `rahman@lenden.test`, Karim Traders uses `karim@lenden.test` and the administrator uses `admin@example.com`. Each supplier uses its alias followed by `@lenden.test`. Drivers sign in by phone using the same local password.

| Company | Alias | Driver phone |
| --- | --- | --- |
| PRAN Foods | pran | 01700000001 |
| Unilever Bangladesh | unilever | 01700000002 |
| Meghna Group of Industries | fresh | 01700000003 |
| ACI Limited | aci | 01700000004 |
| Square Food & Beverage | square | 01700000005 |
| City Group | teer | 01700000006 |
| Nestlé Bangladesh | nestle | 01700000007 |
| Akij Food & Beverage | akij | 01700000008 |
| Bombay Sweets | bombay | 01700000009 |
| Ispahani | ispahani | 01700000010 |
| Bashundhara Paper Mills | bashundhara | 01700000011 |

Use `docker compose -f compose.demo.yaml stop` to stop the backend. The grocery setup uses separate volumes for PostgreSQL and uploads. Normal restarts preserve orders. Never run the older fixture suite on a working shop. Use a disposable Compose project with `LENDEN_CATALOGUE=legacy` for the older browser tests or `market` for `frontend/e2e/market.spec.ts`.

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
│   │   ├── controllers/         # FastAPI route handlers (Features 1–14)
│   │   └── services/            # Domain & business logic
│   ├── migrations/              # Unified Alembic migrations (head: payment_terms_0016)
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
│   │   └── components/          # UI tabs for Features 1–14
│   └── vite.config.ts
├── compose.yaml                 # Docker Compose configuration
└── vercel.json                  # Hosted frontend and API routing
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
| M2 — F7 | Nearby order suggestions, driver registration, licence review, vehicle capacity and route adjustment | Supplier, Driver, Admin |
| M2 — F8 | Driver phone and password login, delivery stage updates, proof of delivery & tracking | Supplier, Driver, Retailer |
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
- **Driver registration** — In Supplier → Deliveries → Drivers & vehicles, invite a driver by phone. The driver uses the private invitation under Driver login → Register as a driver to set a password and submit licence and vehicle information. Production sends the invitation by SMS. Demo shows it to the supplier. Admin → Driver applications provides private document review.
- **Delivery workflow** — Review nearby shops under Ready to assign or choose orders manually. Confirm the driver, date and load, then select Assign & notify driver. Assigned routes provides a map, manual ordering, automatic optimization and reassignment. Drivers sign in using phone and password. Their account shows assigned shops, directions, loads and delivery proof. Production also attempts SMS notification.
- **Existing installations** — Run `python -m alembic upgrade head` before starting the new API. Reinvite registered drivers who need first passwords. Local driver phones run from `01700000001` through `01700000011` with the configured demo password. See [Feature 7](spec.md#feature-7-driver-registration-and-route-suggestions).
- **Integration hooks:** Delivery proof calls `record_delivery_stage` in `app/services/fulfilment.py` with a locked order loaded via `owned_order(..., lock=True)` in `app/services/orders.py`.

### Sidebar and profile photos

Refresh backend dependencies from `backend/requirements.txt` and run `python -m alembic upgrade head` from the backend environment. Docker users should rebuild the API image. Existing accounts use initials until they choose a photo. Click the avatar to manage it.

Verified suppliers can open Incoming Orders, My Products, Complaints and Returns directly. Retailers also have separate Complaints and Returns pages. Search or filter first, then select **Export CSV** to download the visible results. See [the specification](spec.md#account-photos-and-daily-workspaces) for permissions and photo limits.

### Module 3 walkthrough

Reinstall backend requirements (including ReportLab) and run `python -m alembic upgrade head` from backend, or rebuild the demo API. Start from main or an empty database. Standalone Module 3 development databases may have a different migration history.

1. As retailer, choose **Advance + cash on delivery** in My Cart. Accept as supplier and open the order as retailer to simulate the agreed advance.
2. Assign a driver and record arrival and proof. The driver and retailer each enter the remaining cash amount. The retailer confirms delivery. The supplier confirms receiving the cash from the driver.
3. Open the order or invoice to see the breakdown and download either PDF. Click the profile name for credit standing. To try an overdue balance, use a credit order on an isolated test database.
4. For exceptions use **Inspections** to assign an independent agent. A cash mismatch needs an admin review and fresh amounts. See [spec.md](spec.md#module-3--integrated-features).

The online simulator does not move money. SSLCOMMERZ_STORE_ID, SSLCOMMERZ_STORE_PASSWORD and SSLCOMMERZ_CALLBACK_BASE are reserved backend settings. Filling them does not activate checkout. The validation helper is offline preparation for a future sandbox integration.

### Rehearse a complete delivery

Use the local accounts listed above and the configured password. Sign out when switching roles. Keep the order reference handy.

1. Rahman General Store adds one pack of PRAN Frooto Mango Drink 250 ml to My Cart, selects Advance + cash on delivery and places the order.
2. PRAN Foods opens Incoming Orders, reviews the order, fills from available stock, chooses a free future date and submits the fulfilment decision.
3. Rahman General Store opens Credit ledger, selects the order, opens Order details & payments and simulates a successful Nagad advance. With default terms and prices, ৳48 of ৳240 is held.
4. PRAN Foods opens Deliveries, chooses orders manually, selects the same order and Rafiq Hasan, then assigns and notifies the driver.
5. Driver 01700000001 opens the new route, marks On Route and Arrived, confirms ৳192 collected under Order details & cash, and saves delivery proof with a recipient and 12 units.
6. Rahman General Store opens Invoices & payments, reviews the order, confirms ৳192 cash and confirms complete delivery. Verify the advance is released and the invoice balance is zero.
7. PRAN Foods opens the same order in Credit ledger and confirms ৳192 received. Only the simulated online amount enters the hold. The cash stays with the driver until handover.

## 2026-12-15 · Feature 13, Phase 2

Sign in as PRAN Foods and open **Sales heatmap**. Choose Banani and add Gulshan under **Compare area**. Use **Create area offer** to select PRAN Frooto, a unique code, a label, 15% off and a minimum of one pack. Leave only Banani selected and publish. With the original prices and no better competing promotion, Rahman General Store sees ৳204 per pack and Karim Traders sees ৳240.

After placing an order, return to PRAN's **Sales heatmap → Campaign performance** and select the code. Order uptake appears immediately. Retail sales require shops to record sales in inventory. Comparisons remain unavailable until at least two shops in the same area report the product in each window. Use **My Products** to end an active area campaign. Ended area campaigns retain their reports.


### Activity and administration

Run the backend migrations through activity_0019 before opening the updated frontend. Existing accounts retain their login credentials. Open the bell as a retailer or supplier for recent updates. Select **View all notifications** to search, filter or open a record. Change alert categories from the settings icon or Profile. The browser must be open for live popups.

Sign in as an administrator to open **Overview**. Open **Users & permissions** to review a person or business and change access with a reason. **Activity log → Needs review** lists flagged events. Expanding an event shows its recorded changes and allows an administrator to record review findings. Completed reviews stay in history.

### Vercel presentation environment

The Vercel project builds the Vite frontend from the repository root and forwards /api requests to api/index.py. The hosted prototype uses the lenden_web database on the dedicated lenden-vercel Neon branch. Local Docker uses lenden_demo. Changes do not sync between them.

For a fresh installation, migrate the database, seed the grocery catalogue, create a separate lenden_runtime login and run backend/scripts/hosted_storage.sql as the owner. Store the pooled runtime DATABASE_URL and a unique APP_SECRET as Vercel secrets. Use LENDEN_ENV=demo, LENDEN_CATALOGUE=market and DOCUMENT_STORAGE_BACKEND=postgres for this prototype only. Keep account passwords outside Git.

The hosted version checks due reminders during authenticated inbox visits. Local Docker runs a continuous worker. The serverless function lacks the Docker image's OCR binaries, so licence recognition may require manual review. Use fictional documents and payment data only.

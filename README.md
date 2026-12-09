# LenDen

## Nafis's integrated branch

The combined API runs as `app.main:app`. It serves authenticated inventory, reorder, complaint and return routes alongside verification, catalogue, orders and fulfilment. The integration notes describe quantities, eligibility rules and the delivery dependency.

For local verification on Nafis's Windows machine, start the existing inventory Docker PostgreSQL server. From the repository root in PowerShell, run the following command. It creates the dedicated loopback database `lenden_test_nafis` if necessary. Each test migrates and cleans up its own temporary schema.

```powershell
.\.venv\integration\Scripts\python.exe -m scripts.test_local -q
```

For a persistent integrated API, configure the root environment using a separate empty PostgreSQL development database and the settings in `.env.example`. From the repository root, use the integration environment to apply migrations and serve the API on an unused port.

```powershell
.\.venv\integration\Scripts\python.exe -m alembic upgrade head
.\.venv\integration\Scripts\python.exe -m uvicorn app.main:app --port 8010
```


LenDen is a B2B procurement and inventory platform for independent grocery stores in Bangladesh. This FastAPI backend covers Tahmid’s catalogue, retailer order management, and supplier fulfilment features. It uses Python 3.11, SQLAlchemy, Alembic, and PostgreSQL.

## Run on Windows

Use PowerShell from the repository root. Keep the existing `.env` if you already have one.

```powershell
if (!(Test-Path .venv\Scripts\python.exe)) { python -m venv .venv }
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
if (!(Test-Path .env)) { Copy-Item .env.example .env }
```

Set `DATABASE_URL` in `.env`. Before running migrations or the seed script with Neon, select `tahmid-module-1-2` and the intended database in Neon Console → Connect. Check that the host and database in `.env` match that selection. A successful login only identifies a reachable database.

Use local, random values for `APP_SECRET` and `DEMO_PASSWORD`. If you copied the example, this command replaces just those placeholders without displaying the generated values. Keep the same demo password for repeat seeding.

```powershell
.\.venv\Scripts\python.exe -c "from pathlib import Path; import secrets; p=Path('.env'); d=p.read_bytes(); p.write_bytes(d.replace(b'REPLACE_WITH_A_RANDOM_SECRET', secrets.token_urlsafe(48).encode()).replace(b'REPLACE_WITH_A_LOCAL_DEMO_PASSWORD', secrets.token_urlsafe(24).encode()))"
.\.venv\Scripts\python.exe -m alembic upgrade head
.\.venv\Scripts\python.exe -m scripts.seed
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload
```

Open [Swagger UI](http://127.0.0.1:8000/docs). The seed creates two fictional retailers and two fictional suppliers. Their password is your local `DEMO_PASSWORD`. Running the seed again preserves existing demo rows, their passwords, and their order progress. The active demo promotion expires 90 days after first seeding.

| Role | Demo email | Pending edits and cancellations |
| --- | --- | --- |
| Retailer | `retailer-a@demo.lenden.invalid` | Depends on supplier |
| Retailer | `retailer-b@demo.lenden.invalid` | Depends on supplier |
| Supplier | `supplier-a@demo.lenden.invalid` | Allowed |
| Supplier | `supplier-b@demo.lenden.invalid` | Disabled |

## Demonstrate in Swagger

1. Call `POST /auth/login` with retailer A’s email and the local demo password. Copy the `access_token` into **Authorize**. Swagger adds the Bearer header.
2. Call `GET /catalogue/products` with `search=soda`, `available=true`, and `page_size=1`. Use page 2 or get the details of a product using its ID. Look up `DEMO-LIME` and `DEMO-RICE` for the next step. `GET /retailer/recommendations` lists usable suggestions.
3. Call `POST /retailer/orders` with a fresh UUID (run `[guid]::NewGuid().ToString()` in PowerShell). In the example below replace product IDs with yours. Four packs of lime earn the active 10% discount and three packs of rice satisfy its minimum. The response contains two orders, one per supplier.

   ```json
   {
     "request_id": "cb187e40-7e75-410e-8b48-0902b6e2f52e",
     "items": [{"product_id": 1, "quantity": 4}, {"product_id": 5, "quantity": 3}]
   }
   ```

   To use a reorder recommendation, send an item such as `{"recommendation_id": 1}` with an ID from your recommendation list. An optional `quantity` overrides the suggested number of packs. Repeat the same submission with the same UUID to retrieve the same orders.

4. As retailer A, try `PATCH /retailer/orders/{order_id}` on the pending lime order with `{"items":[{"item_id":1,"quantity":5}]}`, using that order’s item ID. You can also cancel a different eligible pending order with `POST /retailer/orders/{order_id}/cancel`.
5. Log in as supplier A and replace the token in **Authorize**. Open `GET /supplier/orders?group=pending`. For the lime order, submit `POST /supplier/orders/{order_id}/fulfilment`. Use that order’s item ID, the same supplier’s orange soda product ID, and a date today or later (UTC).

   ```json
   {
     "expected_delivery": "2027-01-15",
     "items": [{"item_id": 1, "confirmed_packs": 2, "replacement": {"product_id": 2, "quantity": 2}}]
   }
   ```

   This example confirms two original packs and offers two replacement packs. Send every order item once. A line with zero confirmed packs and no replacement is rejected. Leave `expected_delivery` out for a fully rejected order.

6. Switch back to retailer A and open `GET /retailer/orders/{order_id}`. Review the proposed product, pack quantity, and quoted price. Call `POST /retailer/orders/{order_id}/replacements/{replacement_id}/decision` with `{"decision":"approve"}` or `{"decision":"reject"}`. Retrieve the order again to see its status, totals, and history.

## Order and stock rules

- A quantity always counts whole **packs**. The pack label and units per pack describe its contents. Catalogue price filters use the regular price per pack in BDT, and `available=true` means enough stock to meet the product minimum.
- Checkout applies the best non-expired percentage offer whose minimum pack quantity is met. Unit prices round to two decimals before multiplication. Orders preserve the product name, pack label, price, and offer snapshots. A pending edit recalculates changed lines at current prices. The requested total represents the retailer’s current request, while the confirmed total counts supplier-confirmed original packs and retailer-approved replacements.
- Placing an order checks stock and leaves it available. The supplier’s fulfilment decision allocates confirmed original packs. Retailer approval separately allocates the replacement at its quoted price. If stock runs out before either allocation, the API returns HTTP 409 and rolls back that operation. PostgreSQL row locks protect concurrent changes, and the allocation ledger records each deduction.
- Pending cancellation and rejection of a proposal release zero packs because those requests held no stock. Once allocated, stock stays committed through delivery and is deducted only once. A future returns or post-confirmation cancellation workflow would need an explicit stock release. Fulfilment is a single decision covering all order items. Replaying that decision or a replacement decision has no extra stock or history effect.

| Figma group | API statuses |
| --- | --- |
| Pending | `pending` |
| Processing | `accepted`, `partially_fulfilled`, `replacement_pending` |
| Delivered | `delivered` |
| Closed (additional API group) | `rejected`, `cancelled` |

Order history starts with `order_placed`. Fulfilment leaves `delivery_stage` at `not_dispatched`. The delivery integration can later record `on_route` and `delivered_in_inspection` using actual delivery events.

## Run PostgreSQL tests

Use a separate local PostgreSQL database whose name starts with `lenden_test`. For example, with PostgreSQL 18 installed and an existing local PostgreSQL login that can create databases, run the following. Replace the login and path if your installation differs. Fill in the test URL privately if your server needs a password.

```powershell
& 'C:\Program Files\PostgreSQL\18\bin\createdb.exe' -h 127.0.0.1 -p 5432 -U postgres lenden_test
$env:LENDEN_TEST_DATABASE_URL = 'postgresql://TEST_USER:TEST_PASSWORD@127.0.0.1:5432/lenden_test'
.\.venv\Scripts\python.exe -m pytest -q
Remove-Item Env:LENDEN_TEST_DATABASE_URL
```

Tests accept only loopback PostgreSQL, a `lenden_test*` database, and URLs without query options. Each case creates a new schema, applies Alembic and seeds that schema, then removes only that schema. The test runner never reads `DATABASE_URL` for database access.

## Docker

With Docker Compose installed and `.env` ready, use the configured external development database. Compose publishes the API on localhost.

```powershell
docker compose build
docker compose run --rm api python -m alembic upgrade head
docker compose run --rm api python -m scripts.seed
docker compose up api
```

## Teammate integration points

- **Onboarding and verification** create a `Business` account with a lowercase email, the correct role and an Argon2 hash. The account remains unverified until the onboarding workflow approves it. Supplier policy flags control pending edits and cancellations.
- **Catalogue maintenance** owns supplier products, brands, and promotions. Write available quantities in packs, keep monetary fields as decimals, and use row locks or atomic adjustments when changing availability. Create a new product record for a different supplier so existing order lines and replacement quotes retain their supplier. Reassigned products are blocked from quantity edits, stock allocation, and replacement approval on existing orders.
- **Reorder recommendations** can upsert `ReorderRecommendation` by `(retailer_id, product_id)` with `suggested_packs` between 1 and 100,000. Keep IDs stable so past orders retain their recommendation link.
- **Delivery** can call `record_delivery_stage` in `app/fulfilment.py` with an owned order loaded using `owned_order(..., lock=True)`. Commit the delivery event and proof together. Payment integration belongs to its own module.

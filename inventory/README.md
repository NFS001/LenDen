# Inventory lesson 1

Use PowerShell in the repository root. Create the local Python environment once and install the lesson dependencies.

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r inventory/requirements.txt
```

After starting PostgreSQL and applying the migration below, seed two fictional stores and start the practice app locally. Re-running the seed preserves existing balances.

```powershell
.\.venv\Scripts\python.exe -m inventory.dev_fixtures
.\.venv\Scripts\python.exe -m uvicorn inventory.dev_app:app
```

Append the printed `demo-nafis` path to `http://127.0.0.1:8000` to read that shop's saved rice balance. Try the printed `demo-other` path for a 404, or `/inventory/items/abc` for an invalid integer. The development app always acts as demo-nafis. Press Ctrl+C in PowerShell to stop the server.

## Local PostgreSQL for Nafis

Run these commands in PowerShell from the repository root with Docker Desktop running. On a new checkout, copy `inventory/.env.example` to `inventory/.env` and replace the placeholder with a unique password before first startup. Keep that file private. The PostgreSQL image sets the database password when initializing an empty volume.

```powershell
docker compose -f inventory/compose.yaml up -d --wait
docker compose -f inventory/compose.yaml exec db psql -U postgres -d nafis_inventory_dev
```

At the SQL prompt, run `SELECT current_database();` and enter `\q` to leave. From Windows the database listens at `127.0.0.1:55432`. The local bootstrap account is `postgres`. To pause the database while keeping its files, run `docker compose -f inventory/compose.yaml stop`. Use the first command above to resume.

With the dependencies installed and the database running, verify the connection from Windows Python. This runs the same read-only SQL query through SQLAlchemy and prints `nafis_inventory_dev`.

```powershell
.\.venv\Scripts\python.exe -m inventory.check_database
```

## Inventory migrations

From the repository root, apply pending inventory migrations to the local development database. Then check the installed revision.

```powershell
.\.venv\Scripts\python.exe -m alembic -c inventory/alembic.ini upgrade head
.\.venv\Scripts\python.exe -m alembic -c inventory/alembic.ini current
```

Revision `inv_0001` introduces one stock balance per store and SKU. Alembic records the installed revision in `inventory_alembic_version`.

Revision `inv_0002` adds sale movement history. Each movement references a balance, records a negative change in stock units, and receives a database timestamp. Existing demo balances start with empty movement histories.

## Record one sale

Start the local API and open http://127.0.0.1:8000/docs. Select `POST /inventory/items/{item_id}/sales`, use the item ID printed for demo-nafis, and submit `{"quantity": 2}`. Each successful submission records a separate sale. The receipt shows the movement ID and the remaining balance. Read the same item with GET to check its new quantity.

## Receive purchased stock

In the same API docs select `POST /inventory/items/{item_id}/receipts`. Enter the existing stock item's ID and the quantity actually accepted in its stock unit. For four bags of rice use `{"quantity": 4}`. Each successful submission adds four bags and creates a separate receipt. Use GET to read the resulting balance.

## Record damaged goods

Apply migration `inv_0004` with the migration command above. In the API docs use `POST /inventory/items/{item_id}/damage` with `{"quantity": 1}` when one sellable unit becomes unusable. The response includes the movement ID and remaining sellable quantity. Each successful submission records another write-off.

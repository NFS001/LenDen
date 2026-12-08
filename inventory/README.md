# Inventory lesson 1

Use PowerShell in the repository root. Create the local Python environment once and install the lesson dependencies.

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r inventory/requirements.txt
```

Start the practice app locally.

```powershell
.\.venv\Scripts\python.exe -m uvicorn inventory.dev_app:app
```

Open http://127.0.0.1:8000/inventory/items/1 for the fictional shop's rice stock. Try item 2 for a missing record and abc for an invalid integer. Press Ctrl+C in PowerShell to stop the server.

## Local PostgreSQL for Nafis

Run these commands in PowerShell from the repository root with Docker Desktop running. On a new checkout, copy `inventory/.env.example` to `inventory/.env` and replace the placeholder with a unique password before first startup. Keep that file private. The PostgreSQL image sets the database password when initializing an empty volume.

```powershell
docker compose -f inventory/compose.yaml up -d --wait
docker compose -f inventory/compose.yaml exec db psql -U postgres -d nafis_inventory_dev
```

At the SQL prompt, run `SELECT current_database();` and enter `\q` to leave. From Windows the database listens at `127.0.0.1:55432`. The local bootstrap account is `postgres`. To pause the database while keeping its files, run `docker compose -f inventory/compose.yaml stop`. Use the first command above to resume.

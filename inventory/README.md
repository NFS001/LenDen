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

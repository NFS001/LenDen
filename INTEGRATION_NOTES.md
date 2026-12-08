# Nafis's integration notes

## Inventory · LDN-1

- Model: StockItem(item_id, name, quantity, unit). The integer identifies a local inventory record. Supplier product IDs and catalogue pack IDs are undecided.
- Endpoint: GET /inventory/items/{item_id}. Returns one StockItemView, 404 for a missing item or 422 for a malformed integer.
- Temporary fixture: inventory/dev_app.py wires one fictional store's dictionary lookup into the controller. Twelve bags of rice are sample data. Whole bags illustrate one possible unit.
- Integration: replace the dictionary lookup with a request-scoped PostgreSQL lookup restricted to the authenticated retailer's store. Agree the store identity with Sabik, pack identifiers and unit conversions with Ashfaq and Tahmid, and lead-time data before calculating reorders. Keep the fixture app local.
- Local database: Docker Compose runs PostgreSQL 17 in project `lenden-nafis-inventory`. Use `127.0.0.1:55432` and database `nafis_inventory_dev` from Windows. See `inventory/README.md` for startup and access.
- Next checkpoint: connect the inventory module to the local database and verify a read-only query. Introduce the first inventory table with an Alembic migration when persistence begins.

## Later features

Complaints (LDN-7) and returns (LDN-8) need order-line ownership and delivery references from Tahmid and Sabik. External ID types, interfaces and stock adjustment timing remain open.

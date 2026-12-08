# Nafis's integration notes

## Inventory · LDN-1

- Model: StockItem(item_id, name, quantity, unit). The integer identifies a local inventory record. Supplier product IDs and catalogue pack IDs are undecided.
- Endpoint: GET /inventory/items/{item_id}. PostgreSQL matches both the item ID and the server-selected store ID. An absent or foreign item returns the same 404. An invalid integer returns 422.
- Development fixtures: inventory/dev_fixtures.py supplies the fixed identity demo-nafis and catalogue metadata for demo-rice-bag. For unfamiliar SKUs the response uses the SKU as the name and null for the unit. The optional seed creates balances for two fictional stores.
- Integration: replace the fixed identity with the signed-in retailer's authorized store from Sabik, and replace the display-name/unit fixture with catalogue metadata from Ashfaq and Tahmid. The local app assumes every caller represents demo-nafis.
- Local database: Docker Compose runs PostgreSQL 17 in project `lenden-nafis-inventory`. Use `127.0.0.1:55432` and database `nafis_inventory_dev` from Windows. See `inventory/README.md` for startup and access.
- Connection check: `python -m inventory.check_database` queries the local database name through synchronous SQLAlchemy and Psycopg.
- Storage: revision `inv_0001` creates `inventory_stock_balances`. Each row has a local item_id, store_id, sku_id and nonnegative quantity. The store/SKU pair is unique. Ownership checks will need the authenticated store on every lookup.
- Provisional interface: store_id and sku_id are opaque text references. Each SKU identifies a specific product size with a stable base stock unit. This lesson counts whole base units. Before integration agree on identifier types, unit precision for weighed goods, and pack conversions with the catalogue team. Then migrate existing references if needed.
- Next checkpoint: define a store-scoped sale movement and its acceptance criteria before implementing any balance changes.

## Later features

Complaints (LDN-7) and returns (LDN-8) need order-line ownership and delivery references from Tahmid and Sabik. External ID types, interfaces and stock adjustment timing remain open.

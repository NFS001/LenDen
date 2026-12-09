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
- Movement history: revision `inv_0002` adds StockMovement(movement_id, item_id, movement_type, quantity_change, recorded_at). The balance reference identifies the store and SKU. This first revision accepts sales with negative whole-unit changes. Other movement types are deferred.
- Sales: POST /inventory/items/{item_id}/sales accepts a positive whole quantity. Both the locked balance update and negative sale movement commit in one transaction. Returns 201 with a receipt, 404 for missing or foreign items, 409 for insufficient stock, and 422 for invalid input. Each successful POST represents a distinct sale.
- Purchase receipts: revision `inv_0003` allows `purchase_received` with a positive quantity in the SKU's stock unit. The quantity represents accepted goods. Order submission alone creates no stock movement. The source of receipt confirmation and supplier pack conversions are integration decisions.
- Receipt API: POST /inventory/items/{item_id}/receipts accepts a positive whole quantity for an existing item in the development store. The locked stock increase and positive movement commit together. Each successful submission is a distinct receipt. Delivery identifiers and duplicate delivery-event handling must be agreed before automating this call.
- Damage: revision `inv_0004` allows negative `damaged` movements. POST /inventory/items/{item_id}/damage accepts a positive whole quantity of previously sellable stock. Each submission records a separate write-off. For reorder calculations, use the resulting sellable balance and filter demand history to sales. Supplier return or credit decisions are separate integration work.
- Agreed supplier-return timing for Feature 10: a sellable unit stays available through the request and approval stages. Deduct it once at physical handover. For goods already written off as damaged, handover has zero additional effect on sellable stock. This rule is documented for future implementation.
- Proposed return details: link damaged returns to the original damage movement and cap cumulative returns at the written-off quantity. Record sellable replacements at receipt. Refunds and credit notes alone have zero stock effect.

## Complaints (LDN-7)

- Model: revision `cmp_0001` follows `inv_0004` in the local Alembic history. A complaint records its order, optional order line, retailer store, responsible supplier, description, initial open status and creation time.
- Retailer routes: POST /orders/{order_id}/complaints opens a complaint with a description and optional order_line_id. GET /complaints/{complaint_id} reads it for the current store. An unknown or foreign order or complaint gives 404; an invalid order line or blank description gives 422. Each successful POST creates a new complaint.
- Local fixtures: demo-nafis owns demo-order-1 with rice-line; demo-other owns demo-order-2 with oil-line. Both use demo-supplier. Use the FastAPI docs in inventory/dev_app.py to try the routes. Complaint records persist in PostgreSQL. Opening a complaint has no stock effect.
- Integration: replace the fixed current_store dependency with Sabik's retailer identity check and DEMO_ORDERS.get with Tahmid's order lookup returning ComplaintOrder (store_id, supplier_id, line_ids). Keep ownership and line checks at the complaint boundary.
- Supplier routes: GET /supplier/complaints/{complaint_id} reads an assigned complaint; POST /supplier/complaints/{complaint_id}/replies accepts a nonblank message. Revision `cmp_0002` stores each reply with the supplier ID and database timestamp. Both detail routes include replies in reply-ID order. Responding leaves status open.
- Local role fixture: the default server role is retailer. In a second PowerShell terminal at the repository root set `$env:LENDEN_DEMO_ROLE = 'supplier'` and run `.\.venv\Scripts\python.exe -m uvicorn inventory.dev_app:app --port 8001`. This local server acts as demo-supplier. Replace both role dependencies with authenticated business identities during integration.
- Decisions: the owning retailer posts a reason and status (resolved or escalated) to /complaints/{complaint_id}/decisions while open. An administrator can review an escalated case at /admin/complaints/{complaint_id} and post a reason to /admin/complaints/{complaint_id}/resolution. Repeated or stale decisions return 409. Changes and decision history commit together. For local admin access, start the same app with LENDEN_DEMO_ROLE=administrator. Replace the demo administrator with verified role and actor ID at integration.
- Next checkpoint: define the eligible order-line and damage references for the first LDN-8 return request.

## Later features

Complaints (LDN-7) and returns (LDN-8) need order-line ownership and delivery references from Tahmid and Sabik. External ID types and the interface for confirming physical handover remain open.

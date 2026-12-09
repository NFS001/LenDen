# Nafis's integration notes

## Delivery tracking and proof

- A verified supplier issues plan-scoped bearer access through `POST /supplier/delivery-plans/{plan_id}/driver-access`. The token lasts 24 hours. Reissuing it or changing the assigned driver reference revokes the old token. The driver can read the assigned stops at `GET /driver/delivery-plan`.
- Driver routes under `/driver/orders/{order_id}/delivery` accept `on_route` and then `arrived` through `PUT /status`. After arrival, `PUT /proof` records the recipient and the individual unit count for each allocated line and product. A missing product has a count of zero. The server records the time. The proof and transition to delivery inspection commit together. Repeating the same proof leaves the original timestamp and quantities intact.
- Retailer and supplier delivery views are scoped to their own orders. Retailers can report missing or incorrect products through the existing order complaint route. The retailer's physical inspection still controls when stock is added, with a limit based on the recorded delivery.
- Apply revision `delivery_proof_0004` before using these routes. Driver access is delegated by the supplier and does not require a separate driver account. Tracking consists of delivery status updates. The proof format records the recipient, time, and quantities.

## Supplier maintenance and delivery planning

- Feature 5 uses the shared catalogue tables. Verified suppliers manage their own products through `/supplier/products`. A product uses a verified brand, a supplier-specific SKU and prices in BDT per pack. Percentage promotions have a minimum number of packs and an expiry. The catalogue and checkout use these same offers and checkout snapshots the price on each order.
- Feature 7 uses `/supplier/delivery-plans`. A plan groups allocated, undispatched orders owned by one supplier in one area on their expected delivery date. Capacity is measured in allocated packs, including approved replacements. The supplier supplies coordinates and a driver reference. The algorithm visits high-priority stops first and chooses the closest remaining stop by straight-line distance within each priority group. The supplier can change the sequence or driver reference.
- A driver reference is a dispatch label. Driver accounts, road travel times, geocoding, tracking and proof of delivery are separate integrations. The area check uses the retailer's registered area and falls back to the allocated products' service area for older accounts.
- Run `alembic upgrade head` to add the plan tables to an integrated database. The source feature branch used a standalone schema. Any records written there require a separate data import.

## Integrated backend as of 9 December 2026

The local branch `nafis/module-1-2-integration` combines the published Sabik and Tahmid branches. Run `app.main:app` against a separate PostgreSQL database migrated with the root Alembic configuration. The original lesson app, fixed identities and rice fixture belong to `inventory.dev_app:app`.

| Feature | Integrated interface |
| --- | --- |
| LDN-1 inventory | A verified retailer's business ID identifies its store. One balance holds individual sellable units of one catalogue product ID. Product IDs distinguish pack variants. A confirmed order allocation snapshots its units per pack. |
| Delivery to inventory | After delivery reaches inspection, the retailer submits the final physical count to `POST /retailer/order-lines/{line_id}/receipt` with product ID and units. Submit one final count per line and allocated product, including approved substitutes. Replaying the same count returns the existing receipt. Read the retailer's receipts at `GET /retailer/orders/{order_id}/receipts`. A legacy allocation with an unknown pack size requires reconciliation. |
| Stock and alerts | Read a balance, record sales or damage under `/inventory/items/{item_id}`. Read `GET /inventory/reorder-alerts?budget=1095` for live in-app alerts. Publish a refreshed plan with `POST /inventory/reorder-alerts/publish`. Tahmid's retailer recommendation and order APIs then accept the resulting recommendation IDs. Republishing retires stale suggestions while preserving historical order links. |
| LDN-7 complaints | Sabik's authenticated role dependencies supply retailer, supplier and admin IDs. Tahmid's order and line IDs route complaints to the responsible supplier. Complaints retain their own replies and decision history. |
| LDN-8 returns | Create via `POST /retailer/returns` with a UUID request ID, receipt ID, quantity in units, reason, requested remedy and optional damage movement ID. Suppliers review via `/supplier/returns` and `/{case_id}/decision`. The retailer records physical handover and settlement. Both parties can list their own cases, including product, order and line. Order history records each transition. |

**Rules used for this integration**

- Eligibility starts at physical receipt. Non-rejected requests consume the available return quantity. Linked damaged goods must also fit the original damage movement's remaining quantity. No time limit or product-category exclusion is specified. A supplier decision records the offered remedy and preserves the original request.
- Sellable stock leaves at handover. Previously written-off goods have zero further effect at handover. Receipt of a same-product replacement restores the accepted units once. Refunds and credit notes record the retailer's settlement reference and have zero inventory effect. Transfers of money and ledger postings belong to separate systems.
- The reorder rule uses the most recent 30 calendar days at most, shortening the denominator for a newly observed item. Only sales count toward demand. At or below expected lead-time demand, target the lead time plus seven review days, round up to packs and enforce the supplier minimum. Allocate a shared optional BDT budget in order of least stock coverage, using catalogue list prices and available packs. Zero stock with no sales calls for manual review. The 30-day window and seven-day review period are policy defaults for team review.
- One final count per allocation supports partial acceptance at inspection. Split deliveries, multiple settlement instalments and replacements of a different SKU after a return would need a team decision. Existing order-fulfilment substitutions use the approved allocated SKU.
- The test suite calls Tahmid's published delivery-stage function at the proof-of-delivery boundary. Connect Sabik's real delivery/proof transaction there when published. Connect Ashfaq's catalogue maintenance to the shared Product data once its implementation is available. There is no driver or supplier management simulation in the integrated API.
- Use a fresh database for this integration. The original inventory database has its own migration table. A standalone Tahmid database at revision 0001 lacks Sabik's account schema. Both require a separately reviewed data migration before reuse.

## Historical standalone lesson notes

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

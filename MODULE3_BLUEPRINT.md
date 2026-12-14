# LenDen Module 3 — Implementation Blueprint (`MODULE3_BLUEPRINT.md`)

> Integration update, 14 December 2026. This is the original design reference. See [the integrated specification](spec.md#module-3--integrated-features) for the current migration chain, simulated payments, fixed credit terms and required agent and retailer inspection before automatic invoice issue.

**Target Features:**
- **Feature 13:** Sales Heatmap & Area Demand Analytics
- **Feature 14:** Invoice Generation & Payment Reconciliation

**Target Stack (Existing Repo Conventions):**
- Backend: Python, FastAPI, SQLAlchemy 2.0 (`Mapped` / `mapped_column`), Alembic (current head: `delivery_proof_0004`), Pydantic v2, PostgreSQL, ReportLab (PDF).
- Frontend: React + TypeScript + Tailwind CSS (`frontend/src/api.ts`, `frontend/src/App.tsx`).

> **Important Cross-Base Note:** `StockBalance` and `StockMovement` live on `InventoryBase` (`app/models/inventory.py`), while `Business`, `Product`, `Order`, `OrderItem`, `DeliveryReceipt`, `ReturnCase`, and new Module 3 models live on `Base` (`app/models/core.py`). Use explicit SQL join conditions (`cast(Business.id, String) == StockBalance.store_id`, `cast(Product.id, String) == StockBalance.sku_id`), matching `app/controllers/inventory.py`.

---

## 1. Exact File Paths

### 1.1 New Files to Create
- **Backend Models:**
  - `backend/app/models/analytics.py`
  - `backend/app/models/invoicing.py`
- **Backend Migration:**
  - `backend/migrations/versions/0005_module3_analytics_invoicing.py` (`down_revision = "delivery_proof_0004"`)
- **Backend Views (Pydantic v2):**
  - `backend/app/views/analytics.py`
  - `backend/app/views/invoicing.py`
- **Backend Services:**
  - `backend/app/services/analytics.py`
  - `backend/app/services/invoicing.py`
  - `backend/app/services/pdf.py`
- **Backend Controllers (FastAPI Routers):**
  - `backend/app/controllers/analytics.py`
  - `backend/app/controllers/invoicing.py`
- **Backend Tests:**
  - `backend/tests/test_analytics_heatmap.py`
  - `backend/tests/test_invoicing_reconciliation.py`
- **Frontend Components:**
  - `frontend/src/components/AnalyticsHeatmapTab.tsx`
  - `frontend/src/components/InvoicesPaymentsTab.tsx`

### 1.2 Existing Files to Update
- `backend/requirements.txt`: add `reportlab>=4.2.0,<5.0.0`.
- `backend/app/models/__init__.py`: import and export `ShopAnalyticsPermission`, `Invoice`, `InvoiceItem`, `PaymentRecord`, `InvoiceAdjustment` in `__all__`.
- `backend/app/main.py`: import and `app.include_router(...)` for `analytics` and `invoicing` routers.
- `frontend/src/App.tsx`: add `'analytics_heatmap'` and `'invoices_payments'` tabs to `TabKey`, `tabs`, and tab rendering.

---

## 2. Exact SQLAlchemy Models & Constraints

All new models inherit from `Base` (`from app.models.core import Base, MONEY, PERCENT`).

### 2.1 `backend/app/models/analytics.py`

#### Class `ShopAnalyticsPermission(Base)`
- `__tablename__ = "shop_analytics_permissions"`
- `__table_args__`:
  - `UniqueConstraint("retailer_id", "supplier_id", name="uq_shop_analytics_retailer_supplier")`
  - `CheckConstraint("retailer_id <> supplier_id", name="ck_shop_analytics_distinct_parties")`
- Columns:
  - `id: Mapped[int] = mapped_column(primary_key=True)`
  - `retailer_id: Mapped[int] = mapped_column(ForeignKey("businesses.id"), nullable=False, index=True)`
  - `supplier_id: Mapped[int] = mapped_column(ForeignKey("businesses.id"), nullable=False, index=True)`
  - `granted: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default=text("false"))`
  - `granted_by_id: Mapped[int] = mapped_column(ForeignKey("businesses.id"), nullable=False)`
  - `granted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))`
  - `revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))`
  - `updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False)`

---

### 2.2 `backend/app/models/invoicing.py`

#### Class `Invoice(Base)`
- `__tablename__ = "invoices"`
- `__table_args__`:
  - `CheckConstraint("currency = 'BDT'", name="ck_invoices_currency")`
  - `CheckConstraint("gross_amount >= 0 AND discount_amount >= 0 AND subtotal_amount >= 0 AND adjustment_total >= 0 AND net_total >= 0 AND paid_amount >= 0", name="ck_invoices_nonnegative_amounts")`
  - `CheckConstraint("status IN ('unpaid', 'partially_paid', 'paid', 'overpaid')", name="ck_invoices_status")`
- Columns:
  - `id: Mapped[int] = mapped_column(primary_key=True)`
  - `invoice_number: Mapped[str] = mapped_column(String(40), unique=True, nullable=False)`
  - `supplier_order_id: Mapped[int] = mapped_column(ForeignKey("orders.id"), unique=True, nullable=False, index=True)`
  - `retailer_id: Mapped[int] = mapped_column(ForeignKey("businesses.id"), nullable=False, index=True)`
  - `supplier_id: Mapped[int] = mapped_column(ForeignKey("businesses.id"), nullable=False, index=True)`
  - `retailer_name: Mapped[str] = mapped_column(String(120), nullable=False)`
  - `retailer_address: Mapped[str | None] = mapped_column(String(255))`
  - `retailer_area: Mapped[str | None] = mapped_column(String(100))`
  - `supplier_name: Mapped[str] = mapped_column(String(120), nullable=False)`
  - `supplier_address: Mapped[str | None] = mapped_column(String(255))`
  - `supplier_tin: Mapped[str | None] = mapped_column(String(20))`
  - `currency: Mapped[str] = mapped_column(String(3), nullable=False, default="BDT", server_default="BDT")`
  - `gross_amount: Mapped[Decimal] = mapped_column(MONEY, nullable=False)`
  - `discount_amount: Mapped[Decimal] = mapped_column(MONEY, nullable=False)`
  - `subtotal_amount: Mapped[Decimal] = mapped_column(MONEY, nullable=False)`
  - `adjustment_total: Mapped[Decimal] = mapped_column(MONEY, nullable=False, default=Decimal("0.00"), server_default="0.00")`
  - `net_total: Mapped[Decimal] = mapped_column(MONEY, nullable=False)`
  - `paid_amount: Mapped[Decimal] = mapped_column(MONEY, nullable=False, default=Decimal("0.00"), server_default="0.00")`
  - `status: Mapped[str] = mapped_column(String(24), nullable=False, default="unpaid", server_default="unpaid")`
  - `due_date: Mapped[date | None] = mapped_column(Date, index=True)`
  - `issued_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)`
  - `updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False)`
- Relationships:
  - `items: Mapped[list["InvoiceItem"]] = relationship(order_by="InvoiceItem.id")`
  - `adjustments: Mapped[list["InvoiceAdjustment"]] = relationship(order_by="InvoiceAdjustment.id")`
  - `payments: Mapped[list["PaymentRecord"]] = relationship(order_by="PaymentRecord.id")`

#### Class `InvoiceItem(Base)`
- `__tablename__ = "invoice_items"`
- `__table_args__`:
  - `UniqueConstraint("invoice_id", "order_item_id", "product_id", name="uq_invoice_items_line_product")`
  - `CheckConstraint("pack_size > 0 AND received_units > 0", name="ck_invoice_items_positive_quantities")`
  - `CheckConstraint("list_pack_price >= 0 AND unit_pack_price >= 0 AND gross_amount >= 0 AND discount_amount >= 0 AND line_total >= 0", name="ck_invoice_items_nonnegative_amounts")`
- Columns:
  - `id: Mapped[int] = mapped_column(primary_key=True)`
  - `invoice_id: Mapped[int] = mapped_column(ForeignKey("invoices.id"), nullable=False, index=True)`
  - `order_item_id: Mapped[int] = mapped_column(ForeignKey("order_items.id"), nullable=False)`
  - `receipt_id: Mapped[int] = mapped_column(ForeignKey("retailer_delivery_receipts.id"), unique=True, nullable=False)`
  - `product_id: Mapped[int] = mapped_column(ForeignKey("products.id"), nullable=False)`
  - `is_replacement: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default=text("false"))`
  - `product_name: Mapped[str] = mapped_column(String(140), nullable=False)`
  - `pack_label: Mapped[str] = mapped_column(String(80), nullable=False)`
  - `pack_size: Mapped[int] = mapped_column(Integer, nullable=False)`
  - `received_units: Mapped[int] = mapped_column(Integer, nullable=False)`
  - `list_pack_price: Mapped[Decimal] = mapped_column(MONEY, nullable=False)`
  - `unit_pack_price: Mapped[Decimal] = mapped_column(MONEY, nullable=False)`
  - `offer_code: Mapped[str | None] = mapped_column(String(64))`
  - `offer_label: Mapped[str | None] = mapped_column(String(100))`
  - `offer_percent: Mapped[Decimal | None] = mapped_column(PERCENT)`
  - `gross_amount: Mapped[Decimal] = mapped_column(MONEY, nullable=False)`
  - `discount_amount: Mapped[Decimal] = mapped_column(MONEY, nullable=False)`
  - `line_total: Mapped[Decimal] = mapped_column(MONEY, nullable=False)`

#### Class `PaymentRecord(Base)`
- `__tablename__ = "payment_records"`
- `__table_args__`:
  - `CheckConstraint("amount > 0", name="ck_payment_records_positive_amount")`
  - `CheckConstraint("currency = 'BDT'", name="ck_payment_records_currency")`
  - `CheckConstraint("payment_phase IN ('advance', 'balance', 'instalment', 'full')", name="ck_payment_records_phase")`
  - `CheckConstraint("(is_test IS TRUE AND confirmation_status IN ('pending', 'test_confirmed', 'failed')) OR (is_test IS FALSE AND confirmation_status IN ('pending', 'verified', 'failed', 'reversed'))", name="ck_payment_records_test_isolation")`
  - `CheckConstraint("receipt_number IS NULL OR (confirmation_status = 'verified' AND is_test IS FALSE)", name="ck_payment_records_receipt_requires_verified")`
- Columns:
  - `id: Mapped[int] = mapped_column(primary_key=True)`
  - `invoice_id: Mapped[int | None] = mapped_column(ForeignKey("invoices.id"), index=True)`
  - `supplier_order_id: Mapped[int | None] = mapped_column(ForeignKey("orders.id"), index=True)`
  - `retailer_id: Mapped[int] = mapped_column(ForeignKey("businesses.id"), nullable=False, index=True)`
  - `supplier_id: Mapped[int] = mapped_column(ForeignKey("businesses.id"), nullable=False, index=True)`
  - `payment_reference: Mapped[str] = mapped_column(String(120), unique=True, nullable=False)`
  - `provider: Mapped[str] = mapped_column(String(40), nullable=False)`
  - `payment_phase: Mapped[str] = mapped_column(String(20), nullable=False, default="instalment", server_default="instalment")`
  - `amount: Mapped[Decimal] = mapped_column(MONEY, nullable=False)`
  - `currency: Mapped[str] = mapped_column(String(3), nullable=False, default="BDT", server_default="BDT")`
  - `is_test: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default=text("false"))`
  - `confirmation_status: Mapped[str] = mapped_column(String(24), nullable=False)`
  - `receipt_number: Mapped[str | None] = mapped_column(String(40), unique=True)`
  - `receipt_issued_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))`
  - `reconciled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))`
  - `confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))`
  - `created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)`

#### Class `InvoiceAdjustment(Base)`
- `__tablename__ = "invoice_adjustments"`
- `__table_args__`:
  - `CheckConstraint("amount > 0", name="ck_invoice_adjustments_positive_amount")`
  - `CheckConstraint("currency = 'BDT'", name="ck_invoice_adjustments_currency")`
  - `CheckConstraint("adjustment_type IN ('refund', 'credit_note')", name="ck_invoice_adjustments_type")`
- Columns:
  - `id: Mapped[int] = mapped_column(primary_key=True)`
  - `invoice_id: Mapped[int] = mapped_column(ForeignKey("invoices.id"), nullable=False, index=True)`
  - `supplier_order_id: Mapped[int] = mapped_column(ForeignKey("orders.id"), nullable=False, index=True)`
  - `return_case_id: Mapped[int] = mapped_column(ForeignKey("retailer_return_cases.id"), unique=True, nullable=False)`
  - `adjustment_type: Mapped[str] = mapped_column(String(24), nullable=False)`
  - `return_settlement_reference: Mapped[str | None] = mapped_column(String(350))`
  - `amount: Mapped[Decimal] = mapped_column(MONEY, nullable=False)`
  - `currency: Mapped[str] = mapped_column(String(3), nullable=False, default="BDT", server_default="BDT")`
  - `applied_by_id: Mapped[int] = mapped_column(ForeignKey("businesses.id"), nullable=False)`
  - `created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)`

---

## 3. Exact Business Rules

### 3.1 Feature 13 — Sales Heatmap & Area Demand Analytics (`services/analytics.py`)
1. **Negative Sale Movement Aggregation:**
   - Query `StockMovement` joined to `StockBalance` (`StockMovement.item_id == StockBalance.item_id`), joined to `Business` (`cast(Business.id, String) == StockBalance.store_id` and `Business.role == "retailer"`), joined to `Product` (`cast(Product.id, String) == StockBalance.sku_id`).
   - Filter strictly:
     - `StockMovement.movement_type == "sale"`
     - `StockMovement.quantity_change < 0`
     - `Product.supplier_id == supplier.id` (external/non-LenDen SKUs and other suppliers' products are excluded automatically).
   - Optional filters: `start_date` / `end_date` (inclusive UTC date bounds on `StockMovement.recorded_at`), `product_id`, `brand_id`, `category`. Validate `start_date <= end_date` (`422` otherwise).
   - Units sold per row = `-StockMovement.quantity_change` (always positive).
2. **Retailer Area Grouping & `"Unknown"` Fallback:**
   - Group by `area_expr = func.coalesce(func.nullif(func.btrim(Business.area), ""), "Unknown")`.
   - Any retailer with `area IS NULL` or blank/whitespace string aggregates under `"Unknown"`.
3. **Single-Shop Area Suppression (Privacy Threshold):**
   - `MIN_SHOPS_PER_AREA = 2`.
   - For every area bucket, compute `distinct_shop_count = func.count(func.distinct(Business.id))`.
   - If `distinct_shop_count < 2`:
     - Set `suppressed = True`, `total_units_sold = None`, `movement_count = None`, `intensity = None`, `distinct_shop_count = None`, `suppression_reason = "Suppressed: fewer than 2 reporting shops in area."`
   - If `distinct_shop_count >= 2`:
     - Set `suppressed = False`, expose `total_units_sold`, `movement_count`, `distinct_shop_count`, and `intensity = round(total_units_sold / max_visible_units, 4)` (where `max_visible_units` is the max `total_units_sold` among **non-suppressed** areas; `0.0` if none).
   - For area product drill-down (`GET /supplier/analytics/heatmap/{area}/products`):
     - Enforce the same `MIN_SHOPS_PER_AREA = 2` check on the area overall **and** per product row; if the area has `< 2` distinct shops, return `suppressed = True` with `products = []` (`suppression_reason` set), never leaking single-shop counts.
4. **Explicit Shop-to-Supplier Permission Opt-In:**
   - Default state is **denied** (`ShopAnalyticsPermission` absent or `granted == False`).
   - Retailer grants or revokes access per supplier via `PUT /retailer/analytics/permissions/{supplier_id}` with `{"granted": true | false}`.
   - Target `supplier_id` must be an existing `Business` with `role == "supplier"` and `verified == True` (`404` otherwise).
   - On `granted == True`: set `granted = True`, `granted_by_id = retailer.id`, `granted_at = now` (if newly granted or re-granted), `revoked_at = None`.
   - On `granted == False`: set `granted = False`, `revoked_at = now`.
   - `GET /supplier/analytics/shops` returns ONLY shops where `ShopAnalyticsPermission.supplier_id == supplier.id AND ShopAnalyticsPermission.granted.is_(True)`, showing ONLY sales of `Product.supplier_id == supplier.id`.
   - `GET /supplier/analytics/shops/{retailer_id}`: verify `Business(id=retailer_id, role='retailer')` exists (`404` if not) and `ShopAnalyticsPermission` has `granted == True` (`403` `"Shop has not granted analytics access to this supplier."` if missing or revoked).
5. **Business & Staff Scoping:**
   - All endpoints use `Retailer` / `Supplier` dependencies from `app/core/auth.py` (which enforce `verified == True` and `role`), scoping all queries to `Business.id` (`retailer.id` / `supplier.id`).
   - When staff logins (Feature 1 / Feature 16) are active on `app/core/auth.py`, resolve the owning `Business.id` (`retailer_id` / `supplier_id`), reject revoked staff tokens immediately (`401`/`403`), and restrict `PUT /retailer/analytics/permissions/{supplier_id}` to the shop proprietor (or staff explicitly granted business-privacy permission; never regular sales clerks).

---

### 3.2 Feature 14 — Invoice Generation & Payment Reconciliation (`services/invoicing.py`, `services/pdf.py`)
1. **Immutable Invoice Snapshot Generation:**
   - Triggered idempotently via `POST /supplier/orders/{order_id}/invoice` or `POST /retailer/orders/{order_id}/invoice` (owning `supplier_id` or `retailer_id` only; `404` otherwise).
   - Acquire `SELECT ... FOR UPDATE` on `Order`.
   - If `Invoice` already exists for `supplier_order_id == order.id`, return it immediately (`status_code = 201` idempotently, without modifying any snapshot fields).
   - Preconditions for creation:
     - `order.delivery_stage == "delivered_in_inspection"` (`409` otherwise: `"Order must reach delivered_in_inspection before invoicing."`).
     - Load all `DeliveryReceipt` rows joined to `OrderItem` where `OrderItem.order_id == order.id`, ordered by `DeliveryReceipt.id`. Require at least 1 receipt (`409` otherwise: `"At least one confirmed delivery receipt is required before invoicing."`).
     - If `DeliveryProof` exists for `order.id`, verify every line in `proof.quantities` with `units > 0` has a matching `DeliveryReceipt` (`409` otherwise: `"Confirm all delivered order lines before generating an invoice."`). Lines with `proof.units == 0` (zero-unit shortage) have no `DeliveryReceipt` and are omitted/valued at `0.00`.
   - Party snapshot: copy `retailer.name`, `retailer.address`, `retailer.area`, `supplier.name`, `supplier.address`, `supplier.tin` onto `Invoice` at creation time.
   - `due_date`: default `(now.date() + timedelta(days=14))` (or explicit `due_date >= now.date()` if provided on request).
   - `invoice_number`: generated after `session.flush()` using `f"INV-{issued_at.strftime('%Y%m%d')}-{invoice.id:06d}"` (guaranteed unique).
2. **Line-Item Valuation from `confirm_receipt()`:**
   - For each `DeliveryReceipt`:
     - Match `(receipt.line_id, receipt.product_id)` against `order_item`:
       - If `receipt.product_id == order_item.product_id`: `pricing = order_item`, `is_replacement = False`.
       - Else if `order_item.replacement` and `order_item.replacement.status == "approved"` and `receipt.product_id == order_item.replacement.product_id`: `pricing = order_item.replacement`, `is_replacement = True`.
       - Else: raise `HTTPException(409, "Receipt product does not match order line or approved replacement.")`.
     - Exact unit math (multiply before dividing, `ROUND_HALF_UP` to 2 decimals):
       - `gross = (pricing.list_price * Decimal(receipt.units) / Decimal(receipt.pack_size)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)`
       - `net = (pricing.unit_price * Decimal(receipt.units) / Decimal(receipt.pack_size)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)`
       - `discount = gross - net`
     - Create immutable `InvoiceItem` with `receipt_id = receipt.id`, `pack_size = receipt.pack_size`, `received_units = receipt.units`, `list_pack_price = pricing.list_price`, `unit_pack_price = pricing.unit_price`, `offer_*`, `gross_amount = gross`, `discount_amount = discount`, `line_total = net`.
   - `Invoice` totals: `gross_amount = sum(item.gross_amount)`, `discount_amount = sum(item.discount_amount)`, `subtotal_amount = sum(item.line_total)`, `adjustment_total = Decimal("0.00")`, `net_total = subtotal_amount`.
   - Auto-link pre-delivery verified payments: find any `PaymentRecord` where `supplier_order_id == order.id`, `invoice_id IS NULL`, `confirmation_status == "verified"`, `is_test.is_(False)`, set `invoice_id = invoice.id` and `reconciled_at = now`, then run `recompute_invoice_status(session, invoice)`.
3. **One-Time Feature 10 Refund / Credit Note Adjustments:**
   - Endpoint `POST /supplier/invoices/{invoice_id}/adjustments` (owning supplier) locks `Invoice` and `ReturnCase` (`FOR UPDATE`).
   - Validation:
     - `ReturnCase` exists (`404`), belongs to this invoice's `supplier_order_id` (`ReturnCase.receipt.line.order_id == invoice.supplier_order_id`, else `404`/`409`).
     - `ReturnCase.status == "completed"` (`409` otherwise: `"Return case must be completed before invoice adjustment."`).
     - `ReturnCase.remedy in ("refund", "credit_note")` (`422` otherwise: `"Replacement returns do not create invoice adjustments."`).
     - Not already present in `invoice_adjustments.return_case_id` (`409` otherwise: `"Return case has already been adjusted on an invoice."`).
   - Adjustment valuation:
     - Find matching `InvoiceItem` for `receipt_id == return_case.receipt_id`.
     - Sum prior `InvoiceAdjustment` amounts for this `receipt_id` (via `ReturnCase.receipt_id == return_case.receipt_id`) and prior returned units (`prior_units`).
     - If `prior_units + return_case.quantity == invoice_item.received_units`:
       `amount = invoice_item.line_total - prior_amount` (guarantees exact full-receipt credit without rounding drift).
     - Else:
       `amount = (invoice_item.unit_pack_price * Decimal(return_case.quantity) / Decimal(invoice_item.pack_size)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)`
       Cap `amount = min(amount, invoice_item.line_total - prior_amount)`.
     - Create `InvoiceAdjustment` with `return_settlement_reference = return_case.reference` (leaving `payment_records.payment_reference` untouched!).
     - Recompute `invoice.adjustment_total += amount`, `invoice.net_total = max(Decimal("0.00"), invoice.subtotal_amount - invoice.adjustment_total)`, and `recompute_invoice_status()`.
4. **Reconciliation & Instalment Receipts:**
   - `recompute_invoice_status(session, invoice)`:
     - Query `SUM(PaymentRecord.amount)` where `PaymentRecord.invoice_id == invoice.id`, `PaymentRecord.confirmation_status == "verified"`, `PaymentRecord.is_test.is_(False)`.
     - Set `invoice.paid_amount = paid_sum`.
     - Status rules:
       - `paid_sum > invoice.net_total` -> `"overpaid"`
       - `paid_sum == invoice.net_total` -> `"paid"`
       - `paid_sum > Decimal("0.00")` -> `"partially_paid"`
       - else -> `"unpaid"`
   - Unmatched payment reconciliation (`POST /supplier/invoices/{invoice_id}/reconcile` or `POST /invoices/{invoice_id}/reconcile`):
     - Reject `409` if selected `payment_record.is_test is True` or `payment_record.confirmation_status != "verified"`.
     - Verify `payment_record.retailer_id == invoice.retailer_id` and `payment_record.supplier_id == invoice.supplier_id`, and `payment_record.invoice_id IS NULL` (`409` if already linked to another invoice).
     - Link `payment_record.invoice_id = invoice.id`, `payment_record.supplier_order_id = invoice.supplier_order_id`, `payment_record.reconciled_at = now`. Recompute invoice status.
   - Instalment Receipt (`POST /invoices/{invoice_id}/payments/{payment_id}/receipt`):
     - Requires `payment.invoice_id == invoice.id`, `payment.confirmation_status == "verified"`, `payment.is_test is False` (`409` for `test_confirmed` / `pending` / `failed` / `reversed`).
     - If `payment.receipt_number` is already set, return idempotently; else assign `f"RCP-{now.strftime('%Y%m%d')}-{payment.id:06d}"` and `payment.receipt_issued_at = now`.
5. **Backend PDF Generation (`services/pdf.py`):**
   - Pure-Python `reportlab.platypus` / `reportlab.pdfgen.canvas` rendering into `io.BytesIO`.
   - `render_invoice_pdf(invoice, items, adjustments, verified_payments) -> bytes`
   - `render_receipt_pdf(invoice, payment, cumulative_paid, instalment_index, total_instalments) -> bytes`
   - Streamed via `Response(content=pdf_bytes, media_type="application/pdf", headers={"Content-Disposition": f'attachment; filename="{filename}"', "X-Content-Type-Options": "nosniff"})`.

---

## 4. Exact Pydantic Schemas (`backend/app/views/`)

All request schemas use `ConfigDict(extra="forbid")`; database-mapped response schemas use `ConfigDict(from_attributes=True)`.

### 4.1 `backend/app/views/analytics.py`

```python
class AnalyticsPermissionUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    granted: bool

class AnalyticsPermissionView(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    retailer_id: int
    supplier_id: int
    supplier_name: str
    granted: bool
    granted_at: datetime | None
    revoked_at: datetime | None
    updated_at: datetime

class AreaDemandBucket(BaseModel):
    area: str
    suppressed: bool
    suppression_reason: str | None = None
    distinct_shop_count: int | None = None
    total_units_sold: int | None = None
    movement_count: int | None = None
    intensity: float | None = None  # 0.0 to 1.0 when not suppressed

class HeatmapResponse(BaseModel):
    supplier_id: int
    min_shops_threshold: int = 2
    start_date: date | None = None
    end_date: date | None = None
    areas: list[AreaDemandBucket]

class AreaProductDemand(BaseModel):
    product_id: int
    sku: str
    product_name: str
    category: str
    distinct_shop_count: int
    total_units_sold: int
    movement_count: int

class AreaProductsResponse(BaseModel):
    area: str
    suppressed: bool
    suppression_reason: str | None = None
    products: list[AreaProductDemand]

class PermittedShopSummary(BaseModel):
    retailer_id: int
    retailer_name: str
    area: str
    granted_at: datetime
    total_units_sold: int
    movement_count: int

class ShopProductSale(BaseModel):
    product_id: int
    sku: str
    product_name: str
    units_sold: int
    movement_count: int

class PermittedShopDetail(BaseModel):
    retailer_id: int
    retailer_name: str
    area: str
    granted_at: datetime
    total_units_sold: int
    products: list[ShopProductSale]
```

### 4.2 `backend/app/views/invoicing.py`

```python
InvoiceStatus = Literal["unpaid", "partially_paid", "paid", "overpaid"]
ConfirmationStatus = Literal["pending", "verified", "test_confirmed", "failed", "reversed"]

class InvoiceGenerateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    due_date: date | None = None

class InvoiceAdjustmentCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    return_case_id: int = Field(strict=True, gt=0, le=2_147_483_647)

class ReconcilePaymentsRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    payment_record_ids: list[int] = Field(default_factory=list, max_length=100)

class InvoiceItemView(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    order_item_id: int
    receipt_id: int
    product_id: int
    is_replacement: bool
    product_name: str
    pack_label: str
    pack_size: int
    received_units: int
    list_pack_price: Decimal
    unit_pack_price: Decimal
    offer_code: str | None
    offer_label: str | None
    offer_percent: Decimal | None
    gross_amount: Decimal
    discount_amount: Decimal
    line_total: Decimal

class InvoiceAdjustmentView(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    invoice_id: int
    supplier_order_id: int
    return_case_id: int
    adjustment_type: Literal["refund", "credit_note"]
    return_settlement_reference: str | None
    amount: Decimal
    currency: str
    created_at: datetime

class PaymentRecordSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    invoice_id: int | None
    supplier_order_id: int | None
    payment_reference: str
    provider: str
    payment_phase: Literal["advance", "balance", "instalment", "full"]
    amount: Decimal
    currency: str
    is_test: bool
    confirmation_status: ConfirmationStatus
    receipt_number: str | None
    receipt_issued_at: datetime | None
    reconciled_at: datetime | None
    confirmed_at: datetime | None
    created_at: datetime

class InvoiceView(BaseModel):
    invoice_id: int
    invoice_number: str
    supplier_order_id: int
    retailer_id: int
    supplier_id: int
    retailer_name: str
    retailer_address: str | None
    retailer_area: str | None
    supplier_name: str
    supplier_address: str | None
    supplier_tin: str | None
    currency: str
    gross_amount: Decimal
    discount_amount: Decimal
    subtotal_amount: Decimal
    adjustment_total: Decimal
    net_total: Decimal
    paid_amount: Decimal
    balance_due: Decimal
    status: InvoiceStatus
    due_date: date | None
    issued_at: datetime
    updated_at: datetime
    items: list[InvoiceItemView]
    adjustments: list[InvoiceAdjustmentView]
    payments: list[PaymentRecordSummary]

class InvoicePage(BaseModel):
    items: list[InvoiceView]
    page: int
    page_size: int
    total: int

class InstalmentReceiptView(BaseModel):
    receipt_number: str
    receipt_issued_at: datetime
    payment_id: int
    invoice_id: int
    invoice_number: str
    supplier_order_id: int
    payment_reference: str
    provider: str
    payment_phase: str
    amount: Decimal
    currency: str
    confirmed_at: datetime | None
    cumulative_paid: Decimal
    invoice_net_total: Decimal
    remaining_balance: Decimal
    instalment_index: int
    total_verified_instalments: int
```

---

## 5. Exact FastAPI Route Paths

### 5.1 Feature 13 Routes (`backend/app/controllers/analytics.py`)

| Method | Path | Auth Dependency | Status | Purpose |
| --- | --- | --- | --- | --- |
| `GET` | `/retailer/analytics/permissions` | `Retailer` | `200` | List all opt-in supplier permissions for the shop (`list[AnalyticsPermissionView]`) |
| `PUT` | `/retailer/analytics/permissions/{supplier_id}` | `Retailer` | `200` | Opt-in or revoke shop-level sales visibility (`AnalyticsPermissionUpdate` -> `AnalyticsPermissionView`) |
| `GET` | `/supplier/analytics/heatmap` | `Supplier` | `200` | Aggregated negative-sale demand by area with `"Unknown"` fallback & `<2` shop suppression (`HeatmapResponse`) |
| `GET` | `/supplier/analytics/heatmap/{area}/products` | `Supplier` | `200` | Per-product area demand (suppressed if `<2` distinct shops; `AreaProductsResponse`) |
| `GET` | `/supplier/analytics/shops` | `Supplier` | `200` | List shops that explicitly opted in (`list[PermittedShopSummary]`) |
| `GET` | `/supplier/analytics/shops/{retailer_id}` | `Supplier` | `200` | Shop-level SKU sales breakdown for opted-in shop (`403` if unpermitted; `PermittedShopDetail`) |

### 5.2 Feature 14 Routes (`backend/app/controllers/invoicing.py`)

| Method | Path | Auth Dependency | Status | Purpose |
| --- | --- | --- | --- | --- |
| `POST` | `/supplier/orders/{order_id}/invoice` | `Supplier` | `201` | Idempotently generate immutable invoice snapshot from `DeliveryReceipt`s (`InvoiceView`) |
| `POST` | `/retailer/orders/{order_id}/invoice` | `Retailer` | `201` | Retailer-triggered idempotent invoice generation for delivered order (`InvoiceView`) |
| `GET` | `/supplier/invoices` | `Supplier` | `200` | Paginated supplier invoices with optional `status` filter (`InvoicePage`) |
| `GET` | `/retailer/invoices` | `Retailer` | `200` | Paginated retailer invoices with optional `status` filter (`InvoicePage`) |
| `GET` | `/invoices/{invoice_id}` | `Account` (verified owner: retailer or supplier) | `200` | Fetch full itemized invoice, adjustments, and payment records (`InvoiceView`) |
| `GET` | `/invoices/{invoice_id}/pdf` | `Account` (verified owner: retailer or supplier) | `200` | Stream `application/pdf` invoice document |
| `POST` | `/supplier/invoices/{invoice_id}/adjustments` | `Supplier` | `201` | Apply one-time completed F10 `refund` / `credit_note` adjustment (`InvoiceView`) |
| `GET` | `/supplier/payments/unmatched` | `Supplier` | `200` | List verified unlinked (`invoice_id IS NULL`) `payment_records` (`list[PaymentRecordSummary]`) |
| `GET` | `/retailer/payments/unmatched` | `Retailer` | `200` | List verified unlinked (`invoice_id IS NULL`) `payment_records` (`list[PaymentRecordSummary]`) |
| `POST` | `/supplier/invoices/{invoice_id}/reconcile` | `Supplier` | `200` | Link matching verified payments (auto by `supplier_order_id` or explicit IDs) & recompute status (`InvoiceView`) |
| `POST` | `/invoices/{invoice_id}/payments/{payment_id}/receipt` | `Account` (verified owner) | `201` | Issue official instalment receipt for a `verified` (`is_test=False`) payment (`InstalmentReceiptView`) |
| `GET` | `/invoices/{invoice_id}/payments/{payment_id}/receipt/pdf` | `Account` (verified owner) | `200` | Stream `application/pdf` instalment receipt |

---

## 6. Step-by-Step Worker Implementation Order

1. **Dependencies:** Add `reportlab>=4.2.0,<5.0.0` to `backend/requirements.txt` and install in `.venv`.
2. **ORM Models:** Create `backend/app/models/analytics.py` and `backend/app/models/invoicing.py`, and export them from `backend/app/models/__init__.py`.
3. **Alembic Migration:** Create `backend/migrations/versions/0005_module3_analytics_invoicing.py` (`down_revision = "delivery_proof_0004"`), creating `shop_analytics_permissions`, `invoices`, `invoice_items`, `payment_records`, and `invoice_adjustments` with all `CHECK`, `UNIQUE`, `FOREIGN KEY`, and `INDEX` definitions. Verify `alembic upgrade head` and `alembic downgrade delivery_proof_0004`.
4. **Pydantic Views:** Create `backend/app/views/analytics.py` and `backend/app/views/invoicing.py`.
5. **Domain Services:**
   - Implement `backend/app/services/analytics.py` (negative sale aggregation, `Unknown` area fallback, `<2` shop suppression, permission checks).
   - Implement `backend/app/services/invoicing.py` (row-locked snapshot generation, `confirm_receipt()` unit valuation, one-time F10 return adjustment, `verified` vs `test_confirmed` reconciliation, instalment receipt issuance).
   - Implement `backend/app/services/pdf.py` (ReportLab invoice & receipt PDF builders).
6. **Controllers & App Wiring:** Create `backend/app/controllers/analytics.py` and `backend/app/controllers/invoicing.py`, and register both routers in `backend/app/main.py`.
7. **Frontend Components:**
   - Create `frontend/src/components/AnalyticsHeatmapTab.tsx` (supplier demand heatmap table/grid with suppressed-area badges and permitted shop drill-down; retailer opt-in toggle list by supplier).
   - Create `frontend/src/components/InvoicesPaymentsTab.tsx` (generate invoice from delivered order, view immutable items, apply F10 return adjustment, reconcile unmatched payments, issue & download PDF invoices/receipts using `fetch` + `Blob` with `Authorization: Bearer <token>`).
   - Wire both tabs into `frontend/src/App.tsx`.
8. **Automated Pytest Verification:**
   - `backend/tests/test_analytics_heatmap.py`: verify negative `sale` aggregation (ignoring `damaged`, `purchase_received`, external goods, other suppliers), `NULL`/blank area -> `"Unknown"`, `1`-shop area suppression vs `2`-shop visibility, opt-in/revocation `403` enforcement.
   - `backend/tests/test_invoicing_reconciliation.py`: verify immutable snapshot after subsequent catalog price change, partial receipt unit math (`ROUND_HALF_UP`), zero-unit shortage line handling, one-time F10 `refund`/`credit_note` adjustment (`409` on duplicate, `422` on `replacement`), isolation of `test_confirmed` (`is_test=True`) payments from `paid_amount` and official receipts (`409`), instalment receipt numbering, and valid `%PDF-` bytes on both PDF endpoints.

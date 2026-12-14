# LenDen Module 3 — Shared Payment, Ledger & Invoicing Interface (`MODULE3_INTERFACE.md`)

> Integration update, 14 December 2026. This is the original design reference. See [the integrated specification](spec.md#module-3--integrated-features) for the current migration chain, simulated payments, fixed credit terms and required agent and retailer inspection before automatic invoice issue.

**Scope:** Shared PostgreSQL / SQLAlchemy contract connecting **Feature 11** (Automated Online Payment & Supplier Settlement — *Nafis*), **Feature 12** (Credit Ledger & Late-Payment Warning Flags — *Tahmid*), and **Feature 14** (Invoice Generation & Payment Reconciliation).

**Base Schema:** Builds on `businesses`, `orders`, `order_items`, `retailer_delivery_receipts`, and `retailer_return_cases` (Alembic migrations `module3_analytics_0005` -> `module3_invoicing_0006` extending `delivery_proof_0004`).

---

## 1. Architectural Invariants

1. **Supplier Order ID as Anchor:** In LenDen, `orders.id` is already split 1-to-1 per `(retailer_id, supplier_id)` at checkout (`app/services/orders.py`). Every invoice, advance payment, and credit ledger entry MUST anchor on `supplier_order_id` (`ForeignKey("orders.id")`).
2. **Strict Reference Separation (F10 vs F11/F14):**
   - **Provider payment references** (`payment_records.payment_reference`) store ONLY payment gateway / bank / MFS transaction IDs (e.g., SSLCommerz `val_id`, bKash `trxID`, bank slip ID).
   - **Feature 10 return-settlement references** (`retailer_return_cases.reference`, snapshotted to `invoice_adjustments.return_settlement_reference`) store ONLY retailer/supplier return settlement notes or references.
   - Code MUST NEVER write a Feature 10 `ReturnCase.reference` into `payment_records.payment_reference` or synthesize fake `payment_records` rows for refunds/credit notes.
3. **Strict Isolation of `TEST` Confirmations vs Verified Feature 11 Confirmations:**
   - `payment_records` enforces a database `CHECK` constraint pairing `is_test` and `confirmation_status`:
     - Live Feature 11 verified payments: `is_test = FALSE` and `confirmation_status = 'verified'`.
     - Simulated / sandbox / demo confirmations: `is_test = TRUE` and `confirmation_status = 'test_confirmed'`.
     - A test record (`is_test = TRUE`) can **never** carry `confirmation_status = 'verified'`.
   - **Settlement & Ledger Rule:** Feature 11 supplier settlement, Feature 12 overdue/trust scoring, and Feature 14 `paid_amount` / official receipt issuance MUST filter strictly on `confirmation_status = 'verified' AND is_test = FALSE`. `test_confirmed` records MUST NEVER reduce `balance_due` or mark an invoice `paid`.
4. **Concurrency & Locking:** Any service mutating `payment_records` or `invoice_adjustments` that updates invoice totals MUST acquire a row lock on the parent `invoices` row (`SELECT ... FOR UPDATE`) before recomputing `paid_amount`, `adjustment_total`, `net_total`, and `status`.

---

## 2. Shared Tables Contract

### 2.1 `invoices` (Owned by Feature 14; Read by F11 & F12)

Immutable header snapshot generated from `orders.id` and `retailer_delivery_receipts`. Monetary summary fields (`adjustment_total`, `net_total`, `paid_amount`, `status`, `updated_at`) are updated only via append-only `invoice_adjustments` and verified `payment_records`.

| Column | SQLAlchemy Type | Constraints & FK | Contract Notes |
| --- | --- | --- | --- |
| `id` | `Integer` | `PRIMARY KEY` | Exposed in API & child FKs as `invoice_id` |
| `invoice_number` | `String(40)` | `UNIQUE, NOT NULL` | Format `INV-YYYYMMDD-NNNNNN` |
| `supplier_order_id` | `Integer` | `FK -> orders.id, UNIQUE, NOT NULL, INDEX` | 1 invoice per supplier order |
| `retailer_id` | `Integer` | `FK -> businesses.id, NOT NULL, INDEX` | Owning retailer business |
| `supplier_id` | `Integer` | `FK -> businesses.id, NOT NULL, INDEX` | Owning supplier business |
| `currency` | `String(3)` | `NOT NULL, DEFAULT 'BDT', CHECK (currency = 'BDT')` | ISO currency code (`BDT`) |
| `gross_amount` | `Numeric(16, 2)` | `NOT NULL, CHECK (gross_amount >= 0)` | Immutable list-price sum of receipted units |
| `discount_amount` | `Numeric(16, 2)` | `NOT NULL, CHECK (discount_amount >= 0)` | Immutable offer discount sum |
| `subtotal_amount` | `Numeric(16, 2)` | `NOT NULL, CHECK (subtotal_amount >= 0)` | Immutable `gross_amount - discount_amount` |
| `adjustment_total` | `Numeric(16, 2)` | `NOT NULL, DEFAULT 0.00, CHECK (adjustment_total >= 0)` | Sum of applied F10 adjustments |
| `net_total` | `Numeric(16, 2)` | `NOT NULL, CHECK (net_total >= 0)` | `GREATEST(0.00, subtotal_amount - adjustment_total)` |
| `paid_amount` | `Numeric(16, 2)` | `NOT NULL, DEFAULT 0.00, CHECK (paid_amount >= 0)` | Sum of `payment_records.amount` where `confirmation_status = 'verified' AND is_test = FALSE` |
| `status` | `String(24)` | `NOT NULL, CHECK (status IN ('unpaid', 'partially_paid', 'paid', 'overpaid'))` | Derived reconciliation status |
| `due_date` | `Date` | `NULLABLE, INDEX` | Credit deadline used by F12 |
| `issued_at` | `DateTime(timezone=True)` | `NOT NULL, SERVER_DEFAULT now()` | Invoice snapshot timestamp |
| `updated_at` | `DateTime(timezone=True)` | `NOT NULL, SERVER_DEFAULT now()` | Last adjustment/reconciliation timestamp |

*(Additional immutable party snapshot columns—`retailer_name`, `retailer_address`, `retailer_area`, `supplier_name`, `supplier_address`, `supplier_tin`—are defined in `MODULE3_BLUEPRINT.md`.)*

---

### 2.2 `payment_records` (Written by Feature 11; Read/Reconciled by F12 & F14)

Stores online gateway transactions (advance payments at checkout, balance payments, instalments, and unmatched provider callbacks).

| Column | SQLAlchemy Type | Constraints & FK | Contract Notes |
| --- | --- | --- | --- |
| `id` | `Integer` | `PRIMARY KEY` | Exposed as `payment_id` |
| `invoice_id` | `Integer` | `FK -> invoices.id, NULLABLE, INDEX` | `NULL` for pre-delivery advance or unmatched payments |
| `supplier_order_id` | `Integer` | `FK -> orders.id, NULLABLE, INDEX` | Known at checkout for advance payments |
| `retailer_id` | `Integer` | `FK -> businesses.id, NOT NULL, INDEX` | Payer retailer business |
| `supplier_id` | `Integer` | `FK -> businesses.id, NOT NULL, INDEX` | Payee supplier business |
| `payment_reference` | `String(120)` | `UNIQUE, NOT NULL` | Provider transaction ID (never F10 `ReturnCase.reference`) |
| `provider` | `String(40)` | `NOT NULL` | e.g. `'sslcommerz'`, `'bkash'`, `'nagad'`, `'manual_bank'`, `'test_sandbox'` |
| `payment_phase` | `String(20)` | `NOT NULL, CHECK (payment_phase IN ('advance', 'balance', 'instalment', 'full'))` | Payment stage |
| `amount` | `Numeric(16, 2)` | `NOT NULL, CHECK (amount > 0)` | Transaction amount |
| `currency` | `String(3)` | `NOT NULL, DEFAULT 'BDT', CHECK (currency = 'BDT')` | Must match invoice currency (`BDT`) |
| `is_test` | `Boolean` | `NOT NULL, DEFAULT FALSE` | Isolates sandbox/demo transactions |
| `confirmation_status` | `String(24)` | `NOT NULL` | `'pending' \| 'verified' \| 'test_confirmed' \| 'failed' \| 'reversed'` |
| `receipt_number` | `String(40)` | `UNIQUE, NULLABLE` | Assigned by F14 (`RCP-YYYYMMDD-NNNNNN`) only when `confirmation_status = 'verified'` |
| `receipt_issued_at` | `DateTime(timezone=True)` | `NULLABLE` | Set by F14 when instalment receipt is issued |
| `reconciled_at` | `DateTime(timezone=True)` | `NULLABLE` | Set by F14 when matched to `invoice_id` |
| `confirmed_at` | `DateTime(timezone=True)` | `NULLABLE` | Provider verification timestamp |
| `created_at` | `DateTime(timezone=True)` | `NOT NULL, SERVER_DEFAULT now()` | Initiation timestamp |

**Mandatory Table Constraint on `payment_records`:**
```sql
CHECK (
    (is_test IS TRUE  AND confirmation_status IN ('pending', 'test_confirmed', 'failed'))
 OR (is_test IS FALSE AND confirmation_status IN ('pending', 'verified', 'failed', 'reversed'))
)
```

---

### 2.3 `invoice_adjustments` (Written by Feature 14; Read by F11 & F12)

Records one-time monetary reductions applied to an `invoices` row from completed Feature 10 `ReturnCase` settlements (`refund` or `credit_note`).

| Column | SQLAlchemy Type | Constraints & FK | Contract Notes |
| --- | --- | --- | --- |
| `id` | `Integer` | `PRIMARY KEY` | Exposed as `adjustment_id` |
| `invoice_id` | `Integer` | `FK -> invoices.id, NOT NULL, INDEX` | Target invoice |
| `supplier_order_id` | `Integer` | `FK -> orders.id, NOT NULL, INDEX` | Matches `invoices.supplier_order_id` |
| `return_case_id` | `Integer` | `FK -> retailer_return_cases.id, UNIQUE, NOT NULL` | Guarantees each F10 return applies **at most once** |
| `adjustment_type` | `String(24)` | `NOT NULL, CHECK (adjustment_type IN ('refund', 'credit_note'))` | Derived from `ReturnCase.remedy` (`'replacement'` excluded) |
| `return_settlement_reference` | `String(350)` | `NULLABLE` | Copied from `ReturnCase.reference`; separate from `payment_reference` |
| `amount` | `Numeric(16, 2)` | `NOT NULL, CHECK (amount > 0)` | Credited value from receipted line unit price |
| `currency` | `String(3)` | `NOT NULL, DEFAULT 'BDT', CHECK (currency = 'BDT')` | Matches invoice currency |
| `applied_by_id` | `Integer` | `FK -> businesses.id, NOT NULL` | Actor business ID |
| `created_at` | `DateTime(timezone=True)` | `NOT NULL, SERVER_DEFAULT now()` | Application timestamp |

---

## 3. Integration Touchpoints for Nafis (F11) & Tahmid (F12)

### For Nafis (Feature 11 — Automated Online Payment & Settlement)
1. **Initiating Advance Payment (at Checkout / Post-Acceptance):** Insert into `payment_records` with `supplier_order_id = order.id`, `invoice_id = NULL` (if invoice not yet generated), `payment_phase = 'advance'`, `currency = 'BDT'`, `is_test = <env_flag>`, `confirmation_status = 'pending'`.
2. **Webhook / IPN Verification:**
   - Never trust client-supplied success flags. Validate gateway signature / validation API server-side.
   - If live-verified: set `confirmation_status = 'verified'`, `is_test = False`, `confirmed_at = now`.
   - If sandbox/demo: set `confirmation_status = 'test_confirmed'`, `is_test = True`, `confirmed_at = now`.
   - If `invoice_id` is already set (or an `invoices` row exists for `supplier_order_id`), lock the `invoices` row and call Feature 14's `reconcile_invoice(session, invoice_id)` so `paid_amount`, `status`, and `receipt_number` stay synchronized atomically.
3. **Balance Due Calculation:** Always pay/settle against `max(0.00, invoices.net_total - invoices.paid_amount)` (which already reflects Feature 10 `invoice_adjustments` and excludes `test_confirmed` records).

### For Tahmid (Feature 12 — Credit Ledger & Late-Payment Warning Flags)
1. **Outstanding Balance Query:** Compute per-invoice balance as `GREATEST(0.00, invoices.net_total - invoices.paid_amount)`. Never read `subtotal_amount` directly without subtracting `adjustment_total`, and never count `payment_records` where `is_test = TRUE` or `confirmation_status != 'verified'`.
2. **Overdue Detection:** Query `invoices` where `status IN ('unpaid', 'partially_paid')` AND `due_date IS NOT NULL` AND `due_date < CURRENT_DATE`.
3. **Late-Payment History:** When evaluating whether an invoice was paid late, compare `MAX(payment_records.confirmed_at)` (for `confirmation_status = 'verified' AND is_test = FALSE`) against `invoices.due_date`.
4. **Supplier vs Retailer Scoping:** Filter `invoices.supplier_id == supplier.id` for supplier views and `invoices.retailer_id == retailer.id` for retailer views.

---

## 4. Implemented Feature 14 HTTP Endpoints (`app/controllers/invoicing.py`)

| Method | Path | Auth | Status | Notes |
| --- | --- | --- | --- | --- |
| `POST` | `/supplier/orders/{order_id}/invoice` | `Supplier` | `201` | Idempotent; snapshots `DeliveryReceipt`s & links verified advance `payment_records` |
| `POST` | `/retailer/orders/{order_id}/invoice` | `Retailer` | `201` | Idempotent retailer-side invoice generation |
| `GET` | `/supplier/invoices` | `Supplier` | `200` | Paginated (`status`, `page`, `page_size`) |
| `GET` | `/retailer/invoices` | `Retailer` | `200` | Paginated (`status`, `page`, `page_size`) |
| `GET` | `/invoices/{invoice_id}` | `current_business` (owner) | `200` | Returns `InvoiceView` (`balance_due` computed) |
| `GET` | `/invoices/{invoice_id}/pdf` | `current_business` (owner) | `200` | `application/pdf` invoice download |
| `POST` | `/supplier/invoices/{invoice_id}/adjustments` | `Supplier` | `201` | Body `{return_case_id}`; one-time F10 `refund` / `credit_note` |
| `GET` | `/supplier/payments/unmatched` | `Supplier` | `200` | Verified live (`is_test = FALSE`) payments with `invoice_id IS NULL` |
| `GET` | `/retailer/payments/unmatched` | `Retailer` | `200` | Verified live (`is_test = FALSE`) payments with `invoice_id IS NULL` |
| `POST` | `/supplier/invoices/{invoice_id}/reconcile` | `Supplier` | `200` | Body `{payment_record_ids}` (empty list auto-matches by `supplier_order_id`) |
| `POST` | `/invoices/{invoice_id}/payments/{payment_id}/receipt` | `current_business` (owner) | `201` | Assigns `RCP-YYYYMMDD-NNNNNN`; rejects `is_test` / non-`verified` (`409`) |
| `GET` | `/invoices/{invoice_id}/payments/{payment_id}/receipt/pdf` | `current_business` (owner) | `200` | `application/pdf` instalment receipt download |

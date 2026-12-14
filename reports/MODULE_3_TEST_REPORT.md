# LenDen Module 3 backend verification report

**Feature 12 · Credit Ledger and Late-Payment Warning Flags · 12 December 2026**

**Publication verification · 13 December 2026.** The sections below preserve the 12 December review snapshot, including its pre-publication Git status. Before publication, a fresh fetch confirmed the same integration and dependency commits. The full isolated PostgreSQL suite passed again, with 96 passed, 0 failed, 0 skipped and exit code 0 in 127.03 seconds. The real Uvicorn workflow passed. Alembic reported `ledger_0007` as the current and sole head, with no new upgrade operations. OpenAPI exposed 98 paths. Coverage on the Feature 12 and integration files measured in section 6 remained 94.75% for statements and 80.57% for branches. The rerun found no new backend defect.

## 1. Executive verdict

**READY WITH STATED LIMITATIONS.** The backend is ready for Tahmid’s local demonstration and review. Real HTTP requests produced an 800 BDT invoice for eight accepted packs out of ten, applied two verified payments, and displayed the correct trading-partner warnings. A separate refusal case affected reputation while the disputed goods remained outside the payable balance.

The final PostgreSQL suite passed **96 of 96**. Payment verification in this implementation is an authenticated administrator’s manual bank-record workflow. Live Feature 11 gateway settlement, Neon deployment and Docker verification remain outside the demonstrated result.

## 2. Repository and branch details

Repository: [NFS001/LenDen](https://github.com/NFS001/LenDen). After `git fetch origin --prune`, the remote branches inspected were `main`, `feature/f13-f14-analytics-invoicing`, `feature/pricing-and-intelligent-routing`, `integration/delivery-proof`, `integration/pricing-routing`, `nafis/module-1-2-integration`, `sabik/module-1-2` and `tahmid/module-1-2`.

The selected base was **`origin/main` at `d8224336d3c09ea10fd20c9a048f22c229fcb2ac`**. Its merge history includes the catalogue, procurement, fulfilment, routing, inventory, verification, complaints, returns and delivery-proof work. Tahmid’s `6927dcbdcd020a967f6a384d068bf4e8bb21828d` reference is represented in that history. The separate invoicing branch supplied a backend dependency at `bb38bbfc5b3833d4a42a14f45ca60ae3f662d37f`; its interface document explicitly assigns its invoice and payment tables to Feature 12 consumers.

The current local branch is **`tahmid-module-3`**. The work and report are uncommitted. Local `main` still points to `5dedab03b6f83b0da03771bbf89418221095f48d`. The pre-existing `frontend/package-lock.json` edit and untracked `how origin` file were preserved. Nothing was pushed, published, merged into main or opened as a pull request. The final scan found no configured private credential values or JWT literals in tracked, deliverable or evidence files. Both local environment files and the cluster credential are ignored.

## 3. Existing project integration

- **Delivery and identity.** Feature 8 already had supplier-created route stops, a driver label, supplier-issued access or OTP, stage transitions and proof. An administrator now assigns a separately authenticated agent account to the actual stop. The agent uses the existing business login, password hashing and JWT infrastructure. Supplier-issued dispatch credentials cannot sign the independent inspection.
- **Invoicing and payments.** The teammate’s Feature 13 and 14 backend, including both migrations, forms one dependency chain. Feature 12 reuses `invoices`, `invoice_items`, `invoice_adjustments` and `payment_records`. It adds the independent evidence requirement at the existing invoice-generation entry point. An earlier inventory intake remains available to Feature 10. Financial eligibility comes from the inspected count.
- **Disputes.** Inspection reports extend the existing `complaints` row. `complaint_decisions` records automatic verification, administrator decisions and reversals. The existing missing-payment complaint and escalation workflow also works with manual payment verification.
- **Payments integration boundary.** Only verified, non-test payment records affect the balance. Unmatched advances, return-settlement references, test confirmations, PDF invoices and instalment receipts retain their Feature 14 roles. The fetched repository supplied no live Feature 11 gateway.

## 4. Implemented functionality

| Area | Observable behavior |
|---|---|
| Inspection | Admin binds an agent to one stop. The agent records presence, physical counts, acceptable units, observations and evidence. The retailer separately records accepted units and reasons. Final statements are immutable. |
| Invoice | One invoice per supplier order. Each allocated original or approved replacement uses its saved pack price, discount and pack size. The payable quantity is the common supported count across dispatch proof, agent verification and retailer acceptance. Zero is valid. |
| Ledger | Owners see invoices, BDT totals, payments, deadlines, disputed amounts, overdue amounts and refund-due credits. The ledger supports pagination, partner and overdue filters, and balances grouped by counterparty. |
| Overdue | A positive eligible balance becomes overdue strictly after the end of its stored due date in Dhaka. Reads calculate current facts. Financial mutations and the maintenance command reconcile durable incidents. A distinct invoice contributes at most once. |
| Reports | Either party can report the other on its own inspected order. Supplier faults require corroboration and an administrator’s responsibility decision. A documented, independently witnessed, unambiguous retailer refusal triggers the serious warning automatically. Silence, contradictory counts, unresolved legitimate issues and accusations alone cannot trigger it. |
| Reputation | Scores derive from eligible late invoices and active verified reports. Incoming orders, order details, catalogue products, supplier profiles and the business’s own reputation endpoint return current warnings. Trading continues at every flag level. |
| Corrections | A party submits a reason and target. An administrator approves or rejects. Supported outcomes include revised retailer acceptance, payment reversal, correction of effective bank confirmation time, and overturning a verified report. Original statements, provider timestamps, payment rows and decisions remain auditable. |
| Access | Each financial view is scoped to its retailer or supplier. The assigned agent can inspect its delivery. Administrators provision agents, review disputes and verify manual payments. Counterparty summaries contain no private evidence, balances or payment references. |

## 5. Requirement-to-test matrix

Files below are in `backend/tests/`. **API** means FastAPI TestClient with actual PostgreSQL. **HTTP** means a separate Uvicorn process and TCP requests. **DB** means direct database assertions or inspection. Parameterized cases share a function name.

| Requirement and expected outcome | Observed result | Test or evidence | Status |
|---|---|---|---|
| Existing account, catalogue, grouping, checkout, stock and replacement behavior | Original 58 cases pass on the final branch, including concurrent stock allocation and atomic rollback | `test_workflows.py::test_concurrent_allocations_use_postgresql_locks`, `test_verification.py::test_order_full_snapshot_and_two_edit_rollback`, baseline/final JUnit · API/DB | PASS |
| Correct, partial, missing, damaged, incorrect, zero and contradictory counts | Seven cases asserted exact invoice, outstanding, disputed amount and stock after a catalogue price change | `test_credit_ledger.py::test_eligible_quantity` · API/DB | PASS |
| Negative, excessive, fractional, Boolean, duplicate, unknown or omitted eligible data | Invalid submissions returned 422. Missing witness blocked finalization with 409. Final witness changes returned 409 | `test_credit_ledger.py::test_access_validation_and_atomic_retry` · API/DB | PASS |
| Identity, stage, reassignment and verification | Before inspection returned 409. Wrong business role returned 403, another agent received 404, dispatch-only token received 401, unverified supplier received 403 | `test_credit_edges.py::test_independent_identity_assignment_and_stages`, `test_verification.py::test_token_errors_and_all_cross_account_order_actions` · API/DB | PASS |
| Approved replacement, saved discount, fractional-pack pricing, rounding, returns | BDT 256.50 for mixed original/replacement receipts. Three refund adjustments summed to exactly 100.00. Test confirmations did not settle an invoice | `test_invoicing_reconciliation.py::test_immutable_invoice_snapshot_receipt_valuation_and_pdf`, `test_zero_unit_shortage_rounding_cap_and_overpaid_status`, `test_feature10_one_time_adjustments_and_test_payment_isolation` · API/DB | PASS |
| One split checkout, two suppliers, rejected substitution | Separate 800.00 and 1,000.00 invoices. The rejected product was absent from inspection and billing. An unrelated supplier’s report returned 404 | `test_credit_transactions.py::test_split_checkout_and_rejected_substitution_never_bills` · API/PostgreSQL | PASS |
| Failure on the second receipt line rolls back the first | 422, no accepted counts, no inventory receipt and no invoice. Retry produced 200.00. Two affected items produced one ten-point incident | `test_credit_transactions.py::test_multiline_rollback_then_single_incident` · API/DB | PASS |
| Privacy, grouped balances and pagination | One buyer saw 1,700.00 across two suppliers. The first supplier saw only 700.00 and received 404 for the second invoice | `test_credit_transactions.py::test_two_suppliers_ledger_privacy_and_pagination` · API | PASS |
| False payment claim, forged amounts and unauthorized writes | A submitted complaint left paid amount at zero. Only reviewed payment reduced debt to 700.00. Invalid amounts returned 422, overpayment 409 and unauthorized payment writes 403 | `test_credit_transactions.py::test_missing_payment_claim_has_no_financial_effect_until_verified`, `test_credit_ledger.py::test_access_validation_and_atomic_retry` · API/DB | PASS |
| Deadline boundaries, partial/late payment, historical retention, zero value | No overdue amount at the exact deadline. One microsecond later, 500.00 overdue. On-time and zero invoices incurred no penalty. Late settlement before maintenance retained one incident | `test_credit_ledger.py::test_boundaries_payments_corrections_and_refund`, `test_credit_edges.py::test_late_settlement_without_maintenance_and_paid_on_time`, `test_credit_transactions.py::test_zero_value_never_becomes_late` · API/DB | PASS |
| Genuine delivery issue, ambiguous responsibility or legitimate partial fulfilment | Corroborated shortage, damage, incorrect product or substitution supported a reviewed outcome. Unclear cause, inconsistent reasons and agreed 8-of-10 fulfilment produced no supplier penalty | `test_credit_edges.py::test_resolver_requires_corresponding_evidence`, `test_partial_fulfilment_and_contradictory_decisions` · API | PASS |
| Silence, absence, legitimate concerns, established refusal and reversal | Pending with no witness or an open pricing complaint. Verified explicit refusal produced immediate red. Authorized reversal restored the remaining valid score | `test_credit_edges.py::test_silence_legitimate_issue_and_unsupported_serious_claim`, `test_credit_http.py::test_real_http_credit_workflow` · API/HTTP/DB | PASS |
| Duplicate, competing and conflicting operations | Concurrent receipts and invoice requests produced one invoice. Repeated reference produced one payment. Competing payments returned 201/409. Conflicting report decisions returned 200/409. Concurrent reversal and verification left one verification and one reversal | `test_credit_ledger.py::test_parallel_receipt_invoice_payment_and_reference`, `test_report_evidence_pending_review_and_races`, `test_credit_edges.py::test_partial_fulfilment_and_contradictory_decisions` · API/DB | PASS |
| Multiple overdue evaluations and independent incidents | Concurrent evaluations retained one row per invoice. Concurrent distinct supplier incidents both counted. Eleven verified faults stopped at zero points | `test_credit_ledger.py::test_boundaries_payments_corrections_and_refund`, `test_credit_edges.py::test_distinct_incidents_concurrently_and_rating_floor` · API/DB | PASS |
| Financial and reputation corrections | Accepted additions got a new deadline. Invalid debt removed the false late penalty. Excess payment became a refund-due credit. A bank-date appeal preserved the provider timestamp. Stale competing acceptance returned 409 | `test_credit_ledger.py::test_boundaries_payments_corrections_and_refund`, `test_credit_transactions.py::test_bank_time_appeal_preserves_provider_record`, `test_credit_edges.py::test_financial_permissions_stale_approvals_and_legacy_intake` · API/DB | PASS |
| Fresh migration, populated upgrade, historical data, repeat seed | One head. Existing orders, accounts and a legacy invoice survived. No historical witness records were invented. Database rejected an invalid FK. Two seed runs retained identical identifiers and counts | `test_credit_migration.py::test_upgrade_preserves_base_and_legacy_invoices`, `test_credit_ledger.py::test_seed_rerun_thresholds_and_database_history` · DB/API | PASS |
| HTTP entry points and warning visibility | Health, Swagger, OpenAPI, authenticated dispatch, witness, receipt, payment, overdue status, both reporting directions, catalogue/order warnings and corrections succeeded | `test_credit_http.py::test_real_http_credit_workflow` · HTTP/DB | PASS |
| Neon branch and Docker execution | No independently verified Neon control-plane session. Docker executable unavailable | Environment inspection · no runtime result | BLOCKED |
| Multiple shipments on one supplier order | Current schema permits one stop, one proof and one invoice per supplier order. Separate supplier orders were exercised | Schema and split-checkout test | NOT APPLICABLE |
| Production settlement, sustained load, physical presence | External gateway absent. No load benchmark or independent physical-presence mechanism | Integration boundaries | NOT TESTED |

## 6. Baseline and final test results

| Run | Collected | Passed | Failed | Skipped | Exit |
|---|---:|---:|---:|---:|---:|
| Fetched main, before importing Feature 14 or implementing Feature 12 | 58 | 57 | 1 | 0 | 1 |
| Final integrated backend | 96 | 96 | 0 | 0 | 0 |

The final run took 153.02 seconds. It includes 58 original cases, six teammate analytics/invoicing cases and 32 new Feature 12 cases, counting pytest parameterizations. The original delivery-proof failure also passes. The two reported warnings are dependency deprecations for FastAPI telemetry and Starlette’s httpx TestClient integration.

Commands ran from `backend`. The baseline already had the dedicated loopback test URL in its process environment.

```powershell
.\.venv\Scripts\python.exe -m pytest -q --tb=no --junitxml=../reports/module3-evidence/baseline.xml
$env:COVERAGE_FILE = '../reports/module3-evidence/.coverage'
$env:CREDIT_TEST_EVIDENCE = '../reports/module3-evidence/http.json'
.\.venv\Scripts\python.exe -m scripts.local_credit coverage run --branch --source=app,scripts -m pytest -q --tb=no --junitxml=../reports/module3-evidence/final.xml
.\.venv\Scripts\python.exe -m coverage json -o ../reports/module3-evidence/coverage.json
```

Across the inspection, ledger, review, invoice services/controllers, ledger models/schemas, policy, seed and reconciliation files in the coverage summary, statement coverage was **94.75% (1,191/1,257)** and branch coverage was **80.57% (282/350)**. Across all measured application and script files, the results were **93.36% (3,920/4,199)** and **79.29% (712/898)** respectively. Coverage covers the pytest process. The Uvicorn child is verified by HTTP assertions and database inspection. Remaining gaps include defensive legacy-data and exception paths, alternate duplicate decisions and startup failure branches. `pip check`, application import, OpenAPI generation (98 paths), compilation, Ruff on the new Python files and `alembic check` passed. Evidence is under the ignored `reports/module3-evidence/` directory.

## 7. Concrete financial evidence

The real HTTP run used a fictional product at **100.00 BDT per pack**, one unit per pack.

| Executed case | Ordered / fulfilled | Agent correct / retailer accepted | Disputed | Expected and actual result |
|---|---|---|---:|---|
| Short shipment | 10 / 10 | 8 / 8 | 0 | Invoice 800.00. The two missing packs added zero debt. Verified 300.00 left 500.00. A further 500.00 left 0.00. |
| Explicit refusal | 10 / 10 | 10 / 8 | 2 packs, 200.00 BDT | Invoice 800.00 before and after the serious warning. Overturning the report changed reputation. A separate retailer acceptance and approved correction brought the invoice to 1,000.00 and the disputed amount to zero. |
| Separately aged invoice | 10 / 10 | 10 / 10 | 0 | 1,000.00 unpaid and 1,000.00 overdue. Its controlled deadline was 26 November 2026 at 17:59:59.999999 UTC. |

In the deterministic boundary test an invoice issued at 18:05 UTC on 1 December fell on 2 December in Dhaka. Its deadline was **16 December 2026 at 23:59:59.999999 Dhaka time**. After a 300.00 payment on 800.00, overdue debt was zero at that instant and 500.00 one microsecond later. Later acceptance added 200.00 with a fresh deadline. A corrected total of 300.00 against 800.00 already paid produced a **500.00 credit due**. The original 800.00 subtotal remained in PostgreSQL.

## 8. Reputation evidence

| Executed state | Score / flag | API warning |
|---|---|---|
| New business | 100 / green | Good standing. |
| First late invoice | 90 / green | Good standing. |
| Two late invoices | 80 / yellow | Caution — late-payment history. |
| Five late invoices | 50 / red | High risk — repeated late payments. |
| First verified supplier fault | 90 / green | Good standing. |
| Two and four supplier faults | 80 and 60 / yellow | Caution — verified delivery issues. |
| Five supplier faults | 50 / red | High risk — repeated verified delivery issues. |
| Eleven supplier faults | 0 / red | High risk — repeated verified delivery issues. |
| Pending or rejected accusation against an otherwise clean business | 100 / green | Good standing. |
| First established serious refusal | 50 / red | Possible fraud — verified receipt discrepancy and refusal. |
| Real HTTP retailer with an existing late incident, then serious refusal, then authorized reversal | 90 → 40 → 90 | Good standing. → Possible fraud — verified receipt discrepancy and refusal. → Good standing. |

Re-verifying the same supplier incident left the score at 90. Reversing that sole incident restored 100. Late-payment history remains a separate category, including when the amount is subsequently paid in full.

## 9. Defects discovered and fixed

| Severity and reproduction | Actual before fix → expected and observed after fix | Affected code and regression |
|---|---|---|
| Medium · repeat a delivery proof on a Dhaka PostgreSQL server | First response used UTC and replay used an equivalent offset string → identical UTC proof on replay | `views/delivery.py`, original `test_delivery_proof_from_route_assignment_to_inventory` |
| High · list catalogue products after adding summaries | Summary construction exhausted the result iterator and returned an empty list → products and the supplier summary both returned | `controllers/catalogue.py`, exact catalogue detail and invoicing tests |
| High · verified advance arrives after inspection automatically issues the invoice | Generating the existing invoice left paid amount at 0.00 → linked the matching 100.00 advance under the invoice lock | `services/invoicing.py`, `test_feature10_one_time_adjustments_and_test_payment_isolation` |
| Medium · compare the same order through retailer and supplier routes | Different optional summaries broke exact response comparisons → both authorized parties receive the same order and current summaries | `services/orders.py`, pagination and replacement rollback regressions |
| Medium · seed the fictional order audit marker | The seeder supplied an authorization-header object as the actor ID → persisted the numeric reviewer ID and repeated all 19 scenarios safely | `scripts/seed_credit.py`, `test_seed_rerun_thresholds_and_database_history` |
| Medium · run Alembic metadata comparison | Imported invoice uniqueness and analytics index declarations differed from the applied migrations → aligned ORM metadata to existing constraints and names | `models/invoicing.py`, `models/analytics.py`, executed `alembic check` |

Security and compatibility changes also separate dispatch tokens from business identities, support the existing `arrived` stage in order responses, scope advance matching to both parties, and cap return credits at billed quantities. No unresolved blocking defect was observed in the final suite.

## 10. Database verification

- **PostgreSQL 18.1**, Python 3.11.9, Windows. Relevant migration chain: `delivery_proof_0004 → module3_analytics_0005 → module3_invoicing_0006 → ledger_0007`. Alembic reported one head and no new upgrade operations.
- Fresh guarded test schemas reached head. A separate populated schema started at the selected integration revision, retained the same account IDs and order states, and preserved a historical 100.00 invoice through upgrade. Reconciliation created no late incident for that unverified historical invoice.
- Direct checks covered foreign keys, inspection quantity constraints, unique report identity and a rejected orphan incident. Concurrent tests counted invoice, payment, decision and incident records. The fixture restricted tests to a loopback `lenden_test` database and removed its temporary schemas. A final query found zero remaining temporary test schemas.
- The separate local `lenden_demo_module3` database was migrated and seeded. Two scenario-seed runs returned the same 19 order IDs. It held 18 invoices totaling 16,400.00 BDT, with 1,300.00 verified paid. One case deliberately awaits witness verification. The private cluster was stopped after verification. Its demo data is retained for replay.
- **Neon was not migrated or seeded.** The available environment had no verified Neon control-plane session or authorized endpoint mapping for `tahmid-module-3`. Neither the older personal connection nor a shared Neon database was used. Deployment requires independent confirmation of the intended project, parent, new branch endpoint and database name. Docker execution was blocked because the executable was unavailable.

## 11. Real HTTP and concurrency verification

Uvicorn listened on an ephemeral loopback port with the temporary PostgreSQL schema. The run logged actors in, browsed the catalogue, placed and fulfilled orders, assigned a stop, used driver OTP login and proof, obtained an independent agent statement, confirmed receipt, invoiced, recorded payments and checked overdue balances. Separate orders exercised supplier-fault review, serious retailer refusal, warnings in order and catalogue responses, a reversal and a financial correction. The final SQL assertions found **five invoices, 800.00 BDT in payment records and four complaint decisions**. The test terminated its Uvicorn child.

Concurrent mutation tests used independent PostgreSQL sessions through TestClient. They covered duplicate confirmations, invoice requests, duplicate payment references, competing payments, report verification versus rejection, correction versus verification, separate incidents and overdue reconciliation. In the payment race, one 300.00 payment and one 500.00 payment persisted against a 1,000.00 invoice. The competing 500.00 request returned 409, leaving exactly 200.00 outstanding.

## 12. Files created or modified

Paths below are relative to the repository. Grouped names share the indicated directory.

| Paths | Contribution |
|---|---|
| `.gitignore`, `README.md`, `reports/MODULE_3_TEST_REPORT.md` | Expose the sanitized report, keep raw evidence private, and document the backend and demonstration. |
| `MODULE3_BLUEPRINT.md`, `MODULE3_INTERFACE.md` | Teammate’s original design and shared contract. This report describes the integrated Feature 12 behavior. |
| `backend/app/main.py`, `backend/app/models/__init__.py`, `backend/requirements.txt` | Router and model registration, plus the team’s invoice PDF dependency. |
| `backend/app/controllers/` — `analytics.py`, `invoicing.py`, `ledger.py` | Analytics, shared invoice/payment operations, inspection, ledger, reputation, reports, corrections and agent provisioning. |
| `backend/app/controllers/` — `catalogue.py`, `orders.py`, `returns.py`, `routing.py`, `verification.py` | Show warnings, reuse atomic inventory receipt handling, lock the driver assignment, and keep agent accounts out of business onboarding. |
| `backend/app/core/auth.py`, `backend/app/models/core.py` | Match token role to the current account and admit the provisioned agent role. |
| `backend/app/models/` — `analytics.py`, `invoicing.py`, `ledger.py` | Shared analytics and invoice models, independent inspection lines, report links, payment verification evidence, corrections and late incidents. |
| `backend/app/services/` — `analytics.py`, `invoicing.py`, `pdf.py`, `catalogue.py`, `orders.py` | Teammate analytics, invoice reconciliation and PDF output, plus current reputation in existing product and order responses. |
| `backend/app/services/` — `credit_policy.py`, `inspections.py`, `ledger.py`, `ledger_reviews.py` | Time and scoring policy, eligible units, balances, payment verification, evidence decisions and auditable corrections. |
| `backend/app/views/` — `analytics.py`, `invoicing.py`, `ledger.py`, `common.py`, `delivery.py` | Request and response schemas, order and product summaries, and stable proof timestamps. |
| `backend/migrations/versions/` — `0005_module3_analytics.py`, `0006_module3_invoicing.py`, `0007_credit_ledger.py` | Two original teammate migrations followed by the additive Feature 12 revision. |
| `backend/scripts/` — `local_credit.py`, `seed_credit.py`, `reconcile_overdue.py` | Select the private Windows PostgreSQL cluster, prepare rerunnable fictional scenarios, and reconcile durable overdue events. |
| `backend/tests/` — `test_analytics_heatmap.py`, `test_invoicing_reconciliation.py`, `test_verification.py` | Teammate regression tests, independent confirmations in the invoice fixture, and exact expectations for the new head and catalogue fields. |
| `backend/tests/` — `test_credit_ledger.py`, `test_credit_edges.py`, `test_credit_transactions.py`, `test_credit_migration.py`, `test_credit_http.py` | Financial, authorization, evidence, race, migration, split-checkout and real HTTP assertions. |

## 13. Decisions and assumptions

1. Feature 14 already used **14 calendar days**. Each invoice stores its due date at issuance. Newly accepted value gets a separate deadline. Times use Dhaka calendar dates and timezone-aware instants.
2. Orders are supplier-specific. One route stop and one proof are supported per order. Counts use the team’s integer physical units, with snapshot pack sizes and Decimal prices. Agreed partial fulfilment and approved replacements define the delivery expectation.
3. The system records the assigned agent’s attestation of presence. A supplier-issued dispatch credential alone has insufficient independence. A serious automatic decision requires a corroborated complete delivery, the agent’s observed refusal, the retailer’s own explicit refusal, supporting evidence, and no unresolved explanatory discrepancy.
4. The score is `max(0, 100 − active penalties)`. A late invoice or verified supplier fault costs 10. Established receipt denial costs 50. Green begins at 90, yellow at 60, red below 60. Historical incidents persist until an authorized correction invalidates them. Reversals change the derived score and preserve the original decision.
5. A receipt correction values the difference at the original price. Reductions remove the most recently added value on that line first. Historical late evaluation uses genuinely payable amounts and timely verified credits. Excess payment becomes credit due. Actual money movement and stock reconciliation follow their respective subsystems.
6. Unverified historical invoices retain their stored balances and are excluded from Feature 12 penalties. A later financial acceptance requires independent support. Quantities beyond that evidence need further dispute handling. An active return on a line is handled through the return workflow.
7. No unattended job was installed. Reads derive accurate status without database writes. Financial mutations reconcile history, and an operator can run the maintenance command in section 14. Demonstration aging is confined to identified fictional orders in the isolated local database.

## 14. Demonstration guide

From PowerShell on this machine:

```powershell
Set-Location 'E:\CSE471\Project\LenDen\backend'
if (!(Test-Path .\.venv\Scripts\python.exe)) { py -3.11 -m venv .venv }
$py = '.\.venv\Scripts\python.exe'
& $py -m pip install -r requirements-dev.txt
& $py -m scripts.local_credit alembic upgrade head
& $py -m scripts.local_credit scripts.seed
& $py -m scripts.local_credit scripts.seed_credit
& $py -m scripts.local_credit uvicorn app.main:app --host 127.0.0.1 --port 8020
```

Open `http://127.0.0.1:8020/docs`. The launcher uses the dedicated project-local PostgreSQL instance on port 55583 and overrides the database destination only for its child process. It expects PostgreSQL 18 in its standard Windows directory. If installed elsewhere, set `$env:LENDEN_PG_BIN` to its actual `bin` directory. The prepared workspace already has a private `APP_SECRET` and `DEMO_PASSWORD`. On a fresh installation, configure these privately in the ignored `backend/.env` before seeding. Use at least 32 random characters for the application secret and 12–256 characters for the demo password.

**Accounts.** Append `@demo.lenden.invalid` to these aliases: `credit-buyer`, `credit-seller`, `credit-agent`, `credit-reviewer`, `credit-slow`, `credit-late`, `credit-short`, `credit-denial`. The reviewer is the fictional administrator. Use the local demo password. In Swagger, call `POST /auth/login` with the account’s email and password, then use **Authorize** with its private bearer token. Switch accounts when the actor changes.

| Demonstration | Exact request on the prepared local seed |
|---|---|
| Normal and partial payment | As buyer, `GET /ledger/1` shows the fully paid invoice. `GET /ledger/3` shows the partial one. As reviewer, `POST /admin/invoices/2/verified-payments` with `{"amount":"300.00","reference":"FICTIONAL-DEMO-REVIEW-300","evidence":"Reviewed fictional bank statement for this demonstration."}`. Buyer’s `GET /ledger/2` then shows 700.00 outstanding. |
| Overdue and progressive warnings | As `credit-slow`, use `GET /ledger?overdue=true` and `GET /reputation/me` for yellow. As `credit-late`, the same requests show red for repeated late payments. |
| Supplier fault | As buyer, `GET /orders/19/inspection-reports` shows two missing packs, the agent statement and the reviewed reason. As `credit-short`, `GET /reputation/me` shows the cumulative delivery warning. To repeat the resolution as reviewer, use `PUT /admin/orders/19/inspection-reports/4` with `{"approve":true,"reason":"Reviewed fictional loading record and agent statement."}`. |
| Serious refusal | As seller, `GET /supplier/orders/24` returns the serious retailer warning. As `credit-denial`, `GET /ledger/18` shows 800.00 payable and 200.00 disputed. `GET /orders/24/inspection-reports` shows the linked statements and decision. |
| Submit and resolve a correction | As `credit-denial`, `POST /orders/24/ledger-corrections` with `{"request_id":"29f0ce64-cb64-45ab-b342-790ccecb62dc","kind":"accepted_units","allocation_id":22,"new_units":10,"reason":"I now accept the two disputed packs."}`. As reviewer, `PUT /admin/orders/24/ledger-corrections/{returned_id}` with `{"approve":true,"reason":"Verified the retailer acceptance and original witness count."}`. `GET /ledger/18` shows 1,000.00 payable. `GET /orders/24/ledger-corrections` shows the later charge and its own due date. |
| Review a reversal | Order 11 already contains a completed reversal. As buyer, `GET /orders/11/inspection-reports` and `GET /orders/11/ledger-corrections` show both the original decision and the reviewed correction. |
| Perform an inspection yourself | Order 9 has dispatch proof and an outstanding report. As agent, `GET /agent/inspections`, then `PUT /agent/orders/9/inspection` with `{"present":true,"evidence":"Signed fictional handover note","lines":[{"allocation_id":7,"delivered":10,"correct":10,"observation":"correct"}]}`. As buyer, `PUT /retailer/orders/9/inspection` with `{"evidence":"I counted all ten packs","lines":[{"allocation_id":7,"accepted":10,"reason":"accepted"}]}`. `POST /retailer/orders/9/invoice` with `{}` returns the invoice. The unsupported allegation carries no penalty. |

Other workflow endpoints include `POST` and `GET /admin/inspection-agents`, `PUT /admin/orders/{order_id}/inspection-agent` with `{"agent_id":7}`, `GET /orders/{order_id}/inspection`, and `POST /orders/{order_id}/inspection-reports` with a `description` and `evidence`. For supplier profile warnings use `GET /catalogue/suppliers/{supplier_id}/reputation`. For invoice items and payment history use `GET /invoices/{invoice_id}`. Retailer and supplier invoice lists, return adjustments, PDF downloads and reconciliation are under the existing invoice routes in Swagger.

To run maintenance or replay the complete workflow, open a second PowerShell in `backend`:

```powershell
$py = '.\.venv\Scripts\python.exe'
& $py -m scripts.local_credit scripts.reconcile_overdue
& $py -m scripts.local_credit pytest -q tests/test_credit_http.py
& $py -m scripts.local_credit pytest -q
```

The HTTP test creates fresh fictional records each time. The demo seed preserves completed scenarios and subsequent demo activity. Stop the foreground API with Ctrl+C. When finished with the prepared private PostgreSQL cluster, its stop command from `backend` is:

```powershell
& 'C:\Program Files\PostgreSQL\18\bin\pg_ctl.exe' stop -w -D '..\.test-postgres\module3\data' -m fast
```

## 15. Remaining issues and final conclusion

**Ready for local backend review and demonstration.** The tested scope includes independent inspection, invoice eligibility, verified payments, overdue history, both reporting directions, progressive warnings, correction audit trails, database isolation and concurrency. The frontend can consume the summaries through the existing APIs.

The team still needs to connect a live payment verifier for real gateway settlement. A database credit records money due back to a party; it does not execute a refund. The current delivery model supports one shipment per supplier order. Report evidence consists of authenticated statements and references. There is no installed unattended scheduler, production load benchmark or independent proof of physical presence. Neon and Docker remain unverified. The work is local and ready for Tahmid’s review before any publication decision.

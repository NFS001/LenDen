# LenDen backend verification report

## 15 December 2026 — Checkout and cash settlement

- Local PostgreSQL regression run covered 135 cases. Initially 130 passed. Four assertions exposed zero balances losing decimal precision and one expected the old catalogue schema. Restored two-decimal balances, updated the contract assertion for supplier terms and reran all five successfully.
- After gating route suggestions, 21 checkout and workflow tests and 10 fleet, routing and delivery tests passed. The five payment choices cover dispatch checks, idempotent confirmation, ownership, restricted credit, mismatch review and supplier cash handover.
- Edge on an isolated Docker stack passed 30 browser cases. The additional case checks profile standing, a ৳48 simulated Nagad advance, ৳192 cash, confirmed receipt, the paid invoice and both PDF downloads. The Bangla invoice was also rendered for visual inspection.
- The local app migrated from ledger_0007 to payment_terms_0016 without reseeding. Its six orders, three routes and one held payment remained intact. Checked API health through the Vite proxy and signed in as retailer, supplier and admin.
- No live gateway, bank account, money transfer, provider escrow, physical cash handover or remote database was tested. Offline validation tests reject mismatched payment fields.


## Ten-feature demo · 11 December 2026

Baseline commit `d822433` passed 58 backend tests on isolated Docker PostgreSQL 17. Implementation commit `2586b91` passed **64 tests in 80.13 seconds** from a detached, clean checkout. The two warnings concern FastAPI's OpenTelemetry and Starlette test-client dependencies. A clean `npm ci` and production frontend build also passed.

- **Connected API workflow.** `tests/test_release_workflow.py` covers new registration, simulated outage and mismatch, successful retry, receipt expiry, two supplier orders, fulfilment, a saved shop entrance, short delivery, complaint, return retry, handover and replacement. It also covers per-store barcode scope, representative confirmation, correction, revocation, stock attribution, separate supplier pricing permission, production rejection of simulated identity, and route sequencing with and without a road-time matrix.
- **Mobile-width browser.** Chrome at 390 × 844 exercised the retailer UI from new registration to mixed checkout, external stock entry, entrance confirmation, physical receipt, complaint, return, handover and replacement. The supplier and driver used the API for their portion of this scenario. A two-pack order of 24 units arrived with 23. One received unit was returned and replaced. Final stock was 23.
- **Runtime.** The isolated demo compose stack migrated and seeded its own PostgreSQL database. Its HTTP health check and OpenAPI endpoint responded. The backend image read a fictional licence number from a generated PDF using local OCR.
- **Field validation outstanding.** Live NID access, camera-based liveness, SMS delivery, issuer-registry access, production retention, barcode scanning on a real shop handset, and a physical Bangladesh delivery run still require validation. Routing tests used an injected travel-time matrix. No live payment or settlement was executed.

To reproduce the backend checks, run the local PostgreSQL test instructions in [README.md](../README.md#running-backend-tests). The demo setup and seeded roles are in [Run the isolated demo](../README.md#run-the-isolated-demo).

## Integrated branch, 9 December 2026

The full suite passed on local Docker PostgreSQL with 54 tests in 42.38 seconds. Each test used its own migrated schema. Two dependency deprecation warnings appeared. The suite includes a live Uvicorn HTTP workflow, the combined complaint escalation workflow, concurrent returns, damaged and sellable stock, replacement and financial settlements, and budget-limited suggestions converted into orders. Python dependency validation passed. The final Docker image also served its health check and integrated OpenAPI document over HTTP inside an isolated container.

Delivery scenarios use the published delivery-stage hook as a test fixture. Real proof capture and supplier catalogue maintenance still depend on the owning teammates' code. The following sections preserve Tahmid's earlier standalone verification.

## 1. Executive verdict

**READY WITH STATED LIMITATIONS.** The three assigned features are ready for a backend demonstration. All 34 final automated cases passed, including a real HTTP workflow on Uvicorn and competing requests against PostgreSQL. The expanded suite exposed two defects across four regression cases. Both defects were fixed and retested. Docker build and runtime verification were blocked because the Docker CLI was unavailable. The teammate-owned subsystems listed below remain outside this verification.

## 2. Tested version and environment

- **When and where** — 8 December 2026, approximately 01:22–01:30 Asia/Dhaka (UTC+06:00), Windows, in the existing `.venv`.
- **Starting state** — `tahmid/module-1-2` was clean at `75605c8c7f4c31567204a8494c5072e58db95c0b`. Local HEAD, the local tracking ref, and the live GitHub branch agreed. The baseline used that version. The final run included the verification changes in the working tree, which became source commit `27a223ce2c8cd4d27ba4c25230e0f512be084ca1`. There were no pre-existing uncommitted edits.
- **Runtime** — Python 3.11.9, local PostgreSQL 18.1, FastAPI 0.163.2, Starlette 1.10.0, Uvicorn 0.34.3, SQLAlchemy 2.0.41, psycopg 3.2.9, Alembic 1.16.2, Pydantic 2.11.7, PyJWT 2.15.1, and argon2-cffi 25.1.0.
- **Test tools** — pytest 8.4.1, HTTPX 0.28.1, and Coverage.py 7.10.7. `pip check` exited 0.
- **Database** — The prior disposable cluster had been removed. I recreated it using the same local PostgreSQL installation and loopback test setup. After the server was ready, I created `lenden_test` on port 55471. Each case used its own randomly named schema at Alembic revision `0001`. The fixture still requires a loopback host, a database name starting with `lenden_test`, and a URL without query options. Its cleanup targets only the schema it creates. The final catalog check found zero disposable schemas and zero public tables in the local test database.
- **References reviewed** — The functional requirements and Figma PDFs, README, application code, Alembic migration, seed script, and existing pytest fixture and workflows. The Figma Pending, Processing, and Delivered groups map to backend status filters, with an additional Closed group for rejected and cancelled orders.

## 3. Results by feature

| Feature | Final result | Before fixes and remaining dependency |
| --- | --- | --- |
| Unified Brand Catalogue and Product Discovery | Verified and active listings, complete product details, all filters, pagination, expiry boundaries, best eligible offers, and rounding passed. | No catalogue visibility or pricing failure reproduced. Supplier-managed catalogue editing stays with the catalogue teammate. |
| Retailer Order Management | Product and recommendation orders, supplier splitting, server totals, stable snapshots, retry handling, ownership, pending policy, and two-item edit rollback passed. | Before the fixes, a saved recommendation could bypass the pack cap, and a pending quantity edit could use a product transferred to another supplier. Both now return the relevant validation or conflict response. |
| Order Fulfilment and Stock Allocation | Acceptance, partial fulfilment, rejection, mixed line decisions, allocation, replacement consent, retry handling, and concurrent decisions passed. | Before the fix, an original allocation or replacement approval could succeed after the product changed supplier. Both now return HTTP 409 without changing the order or stock. Delivery event capture and proof belong to the delivery teammate. |

## 4. Requirement-to-test matrix

The node IDs below use pytest’s `file::test` format. FastAPI TestClient exercises the API in-process. Real HTTP uses a separate Uvicorn process and a network connection to localhost. Database evidence comes from PostgreSQL queries or deliberate fixture-only data changes.

| Requirement or scenario | Expected | Observed | Status | Test node or command | Evidence |
| --- | --- | --- | --- | --- | --- |
| Login and token handling | Valid login works. Missing, malformed, tampered, and expired credentials are denied. | Valid tokens worked. Bad credentials returned 401. Checked responses exposed neither submitted credential values nor tracebacks. | PASS | `tests/test_workflows.py::test_authentication_roles_verification_and_ownership`, `tests/test_verification.py::test_token_errors_and_all_cross_account_order_actions` | TestClient |
| Role, business verification, and ownership | Restrict endpoints by role and verification. Prevent other retailers from reading, editing, cancelling, or deciding replacements and other suppliers from reading or fulfilling the order. | Wrong roles and unverified businesses returned 403. Cross-account actions returned 404 and left tested state intact. | PASS | The two login nodes above and `tests/test_workflows.py::test_replacement_decision_uses_proposed_quantity_and_price` | TestClient and DB |
| Catalogue visibility and detail | List active products from verified suppliers and brands. Return pack, price, offer, minimum, stock, lead time, and service area. | Deactivation and revoked verification removed products from discovery. Detail fields matched the fixture values. | PASS | `tests/test_workflows.py::test_catalogue_search_filters_and_pagination`, `tests/test_verification.py::test_catalogue_inactive_empty_invalid_and_complete_details` | TestClient and DB |
| Search, filters, pagination, and invalid inputs | Handle name, SKU, and brand search, all filter fields, combined filters, valid empty pages, and bad inputs. | Case-insensitive search, literal special-character search, category, supplier, brand, availability and both price bounds worked. Empty results returned empty lists. Invalid values returned 422. | PASS | Same catalogue nodes | TestClient |
| Offer eligibility, expiry, selection, and money | Ignore expired or below-minimum offers. Choose the largest eligible discount, break ties by earliest offer, and round each unit price half up. | At exact expiry the offer disappeared. A tied offer won up to its expiry. A discounted halfway price rounded to BDT 90.05, then four packs totalled BDT 360.20. | PASS | `tests/test_verification.py::test_offer_boundary_best_rate_tie_and_half_up_rounding` | TestClient and controlled clock |
| Split orders, recommendation ownership, retry, and totals | Split by supplier, allow owned suggestions, calculate totals on the server, and prevent duplicate batches. | One request produced two orders. A foreign recommendation returned 404. Replays, including concurrent retries, kept one batch. Changed payload under the same request ID returned 409. | PASS | `tests/test_workflows.py::test_split_minimum_offers_recommendations_and_snapshots`, `tests/test_workflows.py::test_concurrent_retries_create_one_order_batch` | TestClient and DB |
| Order input validation and atomic failure | Reject invalid IDs, empty or duplicate lines, forged prices or totals, non-whole or excessive quantities, and below-minimum quantities. Persist no partial order. | Invalid inputs returned 422, unknown products 404, and insufficient stock 409. Order count stayed unchanged. Oversized saved recommendations now also return 422. | PASS | `tests/test_verification.py::test_order_validation_and_failed_submission_is_atomic`, `tests/test_verification.py::test_recommendation_default_obeys_maximum_whole_pack_limit` | TestClient and DB |
| Snapshots, edit policy, cancellation, and rollback | Preserve original product, pack, price and offer snapshots. Permit pending changes only under supplier policy. Roll back both edits if the second fails. | Catalogue edits left stored snapshots intact. In the failed two-line edit, quantities, prices, totals and history stayed unchanged. A valid edit repriced only the changed line. Permitted cancellations were repeat-safe. | PASS | `tests/test_verification.py::test_order_full_snapshot_and_two_edit_rollback`, `tests/test_workflows.py::test_edits_cancellation_and_history` | TestClient and DB |
| Order lists, history, and Figma mappings | Return owned details and history in the correct status group and page. | Pending, Processing, Delivered and Closed were exercised. Delivery history was produced through the helper. | PASS | `tests/test_verification.py::test_retailer_and_supplier_group_filters_and_pagination`, `tests/test_workflows.py::test_delivery_integration_and_seed_repeatability` | TestClient, helper and DB |
| Fulfilment outcomes and validation | Support full, partial, rejected and mixed lines. Require one decision per item, legal quantities, and a valid date when committing stock or proposing a replacement. | Correct states and totals were returned. Over-confirmation, missing, duplicate or foreign lines, missing or past dates, and a dated full rejection returned 422. UTC today was accepted. | PASS | `tests/test_workflows.py::test_fulfilment_outcomes_and_retry`, `tests/test_verification.py::test_fulfilment_mixed_lines_dates_and_item_validation` | TestClient and DB |
| Fulfilment rollback, retries and races | Leave all lines unchanged on stock conflict. Deduct once for a replay and prevent competing allocations from overselling. | Insufficient stock left the order, allocations and other product stock unchanged. Competing orders for one pack produced one success, one 409, one allocation and zero stock. | PASS | `tests/test_workflows.py::test_insufficient_stock_rolls_back_whole_fulfilment`, `tests/test_workflows.py::test_concurrent_allocations_use_postgresql_locks` | Concurrent TestClient requests and DB |
| Supplier replacement proposal and retailer decision | Limit proposals to eligible products from the order supplier. Present an exact quote and allocate replacement stock only on approval. | Wrong supplier, same product, excessive quantity, below-minimum quantity, and unavailable stock were rejected. Approval used the quoted price after a catalogue price change. Rejection produced no replacement deduction. | PASS | `tests/test_verification.py::test_two_replacements_resolve_independently_and_validate_products`, `tests/test_workflows.py::test_replacement_decision_uses_proposed_quantity_and_price` | TestClient and DB |
| Multiple proposals and stale availability | Keep the order pending while any proposal remains open. Block approval when stock is gone or the product becomes inactive. | Resolving the first proposal kept `replacement_pending`. The last resolution set the final status. Insufficient stock and deactivation returned 409. | PASS | `tests/test_verification.py::test_two_replacements_resolve_independently_and_validate_products`, `tests/test_verification.py::test_replacement_approval_rejects_deactivated_product`, `tests/test_workflows.py::test_replacement_approval_fails_if_stock_is_taken` | TestClient and DB |
| Concurrent approve/approve, approve/reject, and competing proposals | Apply one final decision per proposal and keep aggregate stock nonnegative. | Duplicate approvals made one deduction and one history event. Opposite decisions had one winner and one conflict. Competing approvals for one pack made one allocation. | PASS | `tests/test_verification.py::test_concurrent_replacement_decisions_have_one_effect`, `tests/test_verification.py::test_competing_replacement_approvals_cannot_oversell` | Concurrent TestClient requests and DB |
| Supplier ownership after a catalogue transfer | Block pending edit, original allocation, and replacement approval after reassignment. | All three returned 200 before the fix and 409 afterward. Post-fix order snapshots, history, stock and allocation rows stayed unchanged. | PASS | `tests/test_verification.py::test_supplier_reassignment_cannot_change_existing_order` | DB setup, TestClient, DB assertions |
| Migration, constraints, seed, and cleanup | Apply revision `0001` in fresh schemas. Enforce key checks and FKs. Preserve records when reseeded and clean up only test schemas. | PostgreSQL rejected invalid stock, supplier/item references, and quantities. Two reseeds preserved the fixture rows and links, including an order that had been cancelled. Catalog inspection found no leftover schemas. | PASS | `tests/test_verification.py::test_database_constraints_and_seed_preserve_rows_and_relationships`, post-suite `pg_namespace` inspection | Alembic, helper, DB |
| Delivery integration contract | Reject wrong actor and invalid stage order. Record a valid event once without another deduction. | The helper enforced both rules, recorded the valid sequence, and did not deduct stock again. | PASS | `tests/test_verification.py::test_delivery_helper_rejects_wrong_actor_and_invalid_transitions`, `tests/test_workflows.py::test_delivery_integration_and_seed_repeatability` | Direct helper, TestClient read and DB |
| Actual Uvicorn server | Serve health, docs, and OpenAPI; complete split checkout, fulfilment and both replacement decisions. | Real requests over localhost passed. Final statuses, totals, history, stock and allocation rows agreed. | PASS | `tests/test_live_http.py::test_uvicorn_real_http_workflow` | Real HTTP and DB |
| Neon development database | Confirm revision and basic reads in a read-only transaction. | Revision `0001`, PostgreSQL 18.7, six products, five orders, and three allocation rows were readable. | PASS | Explicit `SET TRANSACTION READ ONLY`, version and count queries | Live DB, read-only |
| Docker image and container runtime | Build and run a container using isolated settings. | Docker CLI unavailable. Docker files were reviewed only. | BLOCKED | PowerShell `Get-Command docker` and standard Windows executable-path check | Environment and code review |

## 5. Baseline and final test results

Set `LENDEN_TEST_DATABASE_URL` privately to the disposable local test database before running these commands.

```powershell
.\.venv\Scripts\python.exe -m pytest --collect-only -q
.\.venv\Scripts\python.exe -m pytest -ra -vv --junitxml=reports/baseline-junit.xml
.\.venv\Scripts\python.exe -m pytest -ra -q tests/test_verification.py --tb=short --junitxml=reports/pre-fix-junit.xml
.\.venv\Scripts\python.exe -m pytest -ra -q tests/test_verification.py -k 'supplier_reassignment or recommendation_default' --junitxml=reports/regression-junit.xml
.\.venv\Scripts\python.exe -m coverage run --branch --source=app,scripts -m pytest -ra -vv --junitxml=reports/final-junit.xml
.\.venv\Scripts\python.exe -m coverage json -o reports/coverage.json
.\.venv\Scripts\python.exe -m coverage xml -o reports/coverage.xml
.\.venv\Scripts\python.exe -m coverage report -m
```

| Run | Exit code | Collected | Passed | Failed | Skipped | Expected failures |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Baseline collection | 0 | 15 | — | — | — | — |
| Baseline | 0 | 15 | 15 | 0 | 0 | 0 |
| Expanded cases before fixes | 1 | 17 | 13 | 4 | 0 | 0 |
| Targeted regression rerun | 0 | 17 (13 deselected) | 4 | 0 | 0 | 0 |
| Final suite | 0 | 34 | 34 | 0 | 0 | 0 |

The final run added 19 cases to the baseline and finished in 23.70 seconds. Coverage exports exited 0. The baseline and final run each reported two dependency deprecations, for OpenTelemetry's logs import and Starlette's TestClient use of HTTPX. Neither caused a test failure.

One pre-fix pytest failure displayed an isolated test token in the diagnostic. That token used a temporary test-only signer. I redacted it from the saved JUnit and changed the shared test helper to use an HTTPX header representation that masks Authorization values. The saved JUnit results retain the original assertion failures.

## 6. Coverage

| Scope | Statements executed | Branches taken |
| --- | ---: | ---: |
| Application and seed combined | 759/779 (97.43%) | 178/190 (93.68%) |
| Application | 703/714 (98.46%) | 157/164 (95.73%) |
| Seed code | 56/65 (86.15%) | 21/26 (80.77%) |

Coverage was measured in the pytest process. It excludes lines executed only by the separate Uvicorn process, which is why the HTTP health handler and normal engine/session initialization appear uncovered even though the real-server test exercised them. Other uncovered paths include several exceptional authentication states, the unknown replacement-ID path, a proposed replacement reduced below availability by another line in the same fulfilment, and seed CLI or configuration-error paths. The percentages measure execution, while the assertions and database observations establish the scenarios that worked.

## 7. Confirmed defects and fixes

| Severity | Reproduction and actual result before the fix | Expected and fix |
| --- | --- | --- |
| High — existing-order supplier ownership | In an isolated schema, create an order or quote under supplier A and change the referenced catalogue product to verified supplier B. Try a pending edit, original-stock fulfilment, or replacement approval. All three returned HTTP 200. The current FK allows this transfer by a catalogue writer. The tests reproduced it with PostgreSQL row updates. | Return 409 before updating an existing order or allocating stock from the wrong supplier. `app/orders.py` and `app/fulfilment.py` recheck the active supplier ID after locking the product row. The README documents creating a new product record for a new supplier. All three regression variants passed and checked unchanged stock and order state. |
| Medium — recommendation quantity cap bypass | Set an owned recommendation to 100,001 packs and give the product sufficient stock. Submit the recommendation without a quantity override. The old API returned 201. | Apply the same 1–100,000 pack limit to saved recommendations and direct orders. `app/schemas.py` provides the shared limit and `app/orders.py` applies it to resolved quantities. The regression now returns 422, creates no order, and still accepts a valid override. |

No blocking defect remains in the verified feature scope.

## 8. Database and stock evidence

- Four lime packs and three rice packs created **two** supplier orders. Their requested totals were **BDT 432.00** after the lime discount and **BDT 1,095.00** for rice. Pending checkout left stock unchanged.
- In the live HTTP workflow, two confirmed lime packs totalled **BDT 216.00**. Two approved orange packs at **BDT 94.50** each brought the confirmed total to **BDT 405.00**. The ledger contained one two-pack allocation per product. Each product's available stock fell by two. A separate rejected replacement left stock unchanged.
- Mixed fulfilment confirmed **4, 1, and 0** packs across three lines, produced **BDT 526.50** confirmed, and wrote exactly two allocations. Losing a stock race left the whole competing order unchanged. Failed multi-item checkout created no orders. When the second quantity edit failed, both lines, the total, and history stayed as they were.
- Repeating the seed preserved business, brand, product, offer, recommendation, order, item, history, replacement, and allocation rows and their relationships, including a cancellation already recorded in the fixture.

## 9. Running server and Docker

A separate Uvicorn process listened on a free loopback port. Real HTTP checked `/health`, `/openapi.json`, `/docs`, login, catalogue, split submission, supplier fulfilment, retailer replacement approval and rejection, and final order history. Direct PostgreSQL queries checked stock and the allocation ledger. I stopped the Uvicorn process and the PostgreSQL cluster started for verification, then removed the disposable cluster directory.

The separate Neon check read version, migration revision and counts only. The mutation tests all ran on local PostgreSQL. **Docker build and runtime are BLOCKED** because the CLI was unavailable.

## 10. Scope and integration limits

- Business onboarding and verification, supplier catalogue administration, and the recommendation generator belong to teammates. This work verified how their records are consumed by the three assigned features.
- Delivery status was exercised through `record_delivery_stage` and then read through the orders API. A complete delivery HTTP API, shipment handling, and proof-of-delivery workflows were outside the test scope.
- Frontend behavior and payment processing were outside the test scope. Swagger demonstrates the backend interfaces directly.

## 11. Demonstrate locally

From the repository root in PowerShell, with the existing development configuration and seeded database:

```powershell
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload
```

1. Open [Swagger UI](http://127.0.0.1:8000/docs). Log in as `retailer-a@demo.lenden.invalid` using the local `DEMO_PASSWORD`. Enter the returned token under **Authorize**.
2. Search the catalogue for soda. Use **DEMO-LIME** and **DEMO-RICE** product IDs to submit four lime packs and three rice packs in one request. Use a fresh `request_id` from `[guid]::NewGuid().ToString()`. Verify two orders and open the lime order history.
3. Log in as `supplier-a@demo.lenden.invalid`. For the lime order, confirm two packs, propose two orange packs, and set a delivery date today or later (UTC). Switch back to the retailer, review the quote, approve or reject it, and check the confirmed total and history. The README includes example JSON bodies.

## 12. Git and publication status

- **Original tested revision** — `75605c8c7f4c31567204a8494c5072e58db95c0b`.
- **Final tested source** — `27a223ce2c8cd4d27ba4c25230e0f512be084ca1`. The feature-branch push succeeded and the live remote ref matched local HEAD.
- **Source files changed** — `.gitignore`, `README.md`, `app/fulfilment.py`, `app/orders.py`, `app/schemas.py`, `requirements-dev.txt`, `tests/test_workflows.py`, `tests/test_verification.py`, and `tests/test_live_http.py`. The staged files passed the secret review.
- **Report publication** — `reports/TEST_REPORT.md` is a separate documentation-only commit on `tahmid/module-1-2`. Its hash is available with `git log -1 --format=%H -- reports/TEST_REPORT.md`. The source tests apply to the code in that publication.
- **Local artifacts** — `reports/baseline-junit.xml`, `reports/pre-fix-junit.xml`, `reports/regression-junit.xml`, `reports/final-junit.xml`, `reports/coverage.json`, and `reports/coverage.xml` stay on the workstation and are ignored by Git. The source push left no uncommitted tracked changes.

## 14 December 2026 — Workspaces and profile photos

- Ran the full backend suite on disposable PostgreSQL 17. All 89 tests passed with two dependency warnings. Coverage includes separate driver and account credentials, optional photo registration for retailers and suppliers, invalid data, replacement and deletion, and receipt ownership and remaining units after a claim.
- All 27 Playwright tests passed in Edge against a freshly seeded isolated demo. Checked product duplication and export, order quantity filling, return review, complaint search and filtered CSV with a simulated formula-like description, profile persistence after reload, removal, and a driver invitation with separate photo and licence uploads. The production frontend build passed with a chunk-size warning. Lint reported 26 warnings.
- Rolled back 0015 to 0014 and reapplied 0015 on a disposable database. Downgrading removes stored thumbnails. Upgraded the existing local demo without reseeding and verified health, supplier login, the profile response and 104 OpenAPI paths. Checked the responsive layout in English and Bangla at 390 pixels.

## Module 3 integration checks · 14 December 2026

- On isolated PostgreSQL, 128 of 129 backend tests passed on the full run. The catalogue snapshot omitted the added supplier reputation object. Updated the expected full response and reran the verification, simulated payment and credit migration files, with all 21 tests passing. All 129 tests have passing results across runs. Two dependency warnings remain.
- All 29 Edge tests passed together after a fresh seed. The walkthrough placed a retailer advance, dispatched a registered driver, recorded proof, signed in as a separately provisioned inspection agent, confirmed receipt as retailer, released the advance, simulated the balance and displayed the invoice. A mocked area response checked suppression and mapping. Live payments, refunds, payouts and shared Neon migrations were outside this test.
- Production frontend build passed with a chunk-size warning. Lint reported 33 warnings. OpenAPI exposes 138 paths. The latest remote main deletion of integration notes was preserved.

## 15 December 2026 — Retailer polish and end-to-end checks

- 32 Edge tests passed. Targeted backend tests covered 31 cases across runs. The new five-method test initially sent an empty HTTP body to an endpoint that requires a JSON object. All six checkout tests passed after the test sent the required object.
- At 1280 × 650 the verification link moved from below the viewport to fully visible. Keyboard focus reached it at 1000 × 480. Stock entry measured 188 px high on desktop. Checked the stacked layout at 390 × 844.
- A virtual camera streamed a [photograph of a retail can](https://github.com/zxing/zxing/blob/master/core/src/test/resources/blackbox/ean13-1/1.png) to the browser decoder. It read 8413000065504. The lookup first returned unknown, then selected the correct 12-unit pack after temporary assignment. The camera stream stopped. No physical webcam, phone or shop packaging was tested.
- Using only the UI on the isolated stack, bought two Lime Soda packs, accepted them, held a simulated Nagad advance of ৳48, assigned Rafiq Hasan, recorded ৳192 cash and proof for 24 units, confirmed delivery as the shop, verified release and acknowledged handover as the supplier. The resulting ৳240 invoice showed zero due. The local database was checked separately without confirming existing orders.

## 2026-12-15 · Grocery and settlement checks

- 137 backend tests passed against isolated PostgreSQL. Two dependency warnings remained. Frontend build succeeded with a chunk-size warning. Lint reported 33 warnings.
- The grocery Playwright test passed on Edge at 390 × 760. Verified eleven supplier profile photos, barcode linking, a twelve-unit refill, subsequent lookup and dialog width. An additional virtual-camera run decoded EAN-13 and stopped the stream. Physical devices and packaging remain untested.
- Verified a PRAN order through acceptance, route assignment, delivery proof, retailer confirmation and settlement. The ৳48 advance plus ৳192 matched cash left ৳0. A separate credit order paid ৳200 then ৳40, with the second field prefilled correctly. Downloaded English and Bangla invoices and confirmed the list showed Paid in full.
- The active local workspace started with 38 distinct photos, 11 supplier logos and zero orders, payments or delivery plans. Browser transactions ran only on the isolated stack. The complete legacy browser suite was not run.

## 2026-12-15 · Feature 13, Phase 1

22 distinct backend tests passed across verification and analytics, including Dhaka midnight, shop permissions and disclosure thresholds. The frontend production build passed. Lint reported 31 warnings. A targeted Edge test selected Mohakhali, filtered to one product, checked marker mode, verified 390 px layout and opened the retailer profile supplier search. A separate registration check suggested Banani from a pin and accepted a correction to Gulshan.

All 11 suppliers returned 12 visible areas. A repeat seed preserved 38 retailers and 97,385 total movements. New accounts recorded 95,947 sales over 90 distinct local dates. All stock ledger totals matched. Order and payment counts remained unchanged. The full regression suite was not run.

## 2026-12-15 · Feature 13, Phase 2

The full backend suite passed 139 tests with two dependency warnings. After final adjustments to campaign editing and assertions, 12 targeted tests passed. The production frontend build passed, with a bundle size warning and 30 lint warnings. All three grocery Playwright tests passed on Edge. The complete legacy browser suite was not run.

The isolated workspace verified a 15% Banani-only offer on PRAN Frooto, its absence in Gulshan, a ৳204 checkout from a ৳240 list price, one participating retailer and one ordered pack. Also verified scheduling, updating and removing a future two-area offer. Inspected the 390 px campaign dialog. The primary workspace retained its 11 offers, 97,385 movements and zero orders and payments. Verified a seven-day area comparison, 12 map markers and CSV download there.


## 15 December 2026 · Activity and access

The isolated PostgreSQL run passed all 141 tests in the initial integration. After adding account detail and flag review checks, 37 focused activity, verification, campaign and workflow tests passed. The final 17-test access, fleet, delivery and payment group also passed. These groups overlap.

Five Edge tests passed against the isolated market stack. They cover retailer scanning, brand photos, area privacy, offer suggestions and checkout, live supplier alerts, read state, order details, administrator account lookup, sign-out confirmation and history search. The TypeScript and Vite build passed. Lint reported warnings and Vite reported large chunks. No test orders were placed in the shared local database.

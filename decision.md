# LenDen decision record

Read [spec.md](spec.md) for the current product summary. This file preserves the reasoning, questions, answers and evidence behind it. For each future LenDen discussion, append a dated entry with the user's request, the response or options discussed, decisions, and anything still open. When a decision changes, reference the earlier entry and update the spec in the same change. Keep credentials, identity documents and biometric samples out of both files.

## 2026-12-11 · Workspace setup and project brief

- The user installed the project-local `grill-me` and `grilling` skills from `mattpocock/skills`. The installer reported one medium-risk Snyk finding for `grilling`. After two questions about discovery, the conversation confirmed that explicitly mentioning `$grill-me` attached its instructions. It delegates to `grilling`. The earlier explanation that it was inaccessible was corrected.
- The user first introduced the registration question, then supplied the full 16-feature brief, preserved below. The working agreement is to work through the existing ten features step by step, backend first, using the existing demo. Frontend redesign and features 11–16 come later.
- The user identified the [published repository](https://github.com/NFS001/LenDen) and [Neon branch](https://console.neon.tech/app/projects/aged-leaf-03887757/branches/br-icy-waterfall-bioxfp3l). The local integration document is [INTEGRATION_NOTES.md](INTEGRATION_NOTES.md). Some sections describe historical standalone implementations.

## 2026-12-11 · Evidence reviewed before design round 1

Local HEAD and the published main commit matched at `d8224336`. There were local edits including the inventory demo. The review inspected source and queried database metadata. It did not exercise a running deployment or run the test suite. The named branch's accessible database, `neondb`, showed nine tables in `neon_auth` and no LenDen application tables. The deployed API's database connection remains unconfirmed.

| Features | Observations from the review |
| --- | --- |
| 1. Verification | Registration, required uploads, phone-code endpoints, approval gates and admin review exist. SMS delivery is stubbed. Checks cover format, completeness and duplicates. These can currently lead to automatic approval. Live face matching and issuer verification are gaps. Seeded demo users are already approved. |
| 2–3. Inventory and catalogue | Sales and damage reduce stock in individual units. Inspection credits received units. Reorder suggestions consider recent sales, lead time, pack size, minimum order and availability. Retailers can browse active offers from verified suppliers and brands. Camera-based barcode lookup and coverage of goods bought outside LenDen remain design topics. |
| 4–6. Ordering and fulfilment | Mixed carts already split by supplier. Checkout snapshots qualifying prices and discounts. Suppliers manage packs, price, stock, service areas and promotions. They can allocate partial quantities or propose replacements that need retailer approval. |
| 7. Routing | Plans group orders by supplier, area and date, enforce pack capacity and allow manual resequencing. Stops are ordered by priority and straight-line distance. Demo coordinates come from the row index. Real shop entrances, road routes and delivery constraints need design. |
| 8. Delivery proof | Drivers update stages and record recipient and actual units. Retailers inspect deliveries before stock is credited. Driver login uses a plan ID and a six-digit code reusable until expiry or rotation. Driver identity, exact navigation and acceptable evidence at handover remain open. |
| 9. Complaints | Retailers raise complaints, suppliers reply, and admins can resolve escalations. Suppliers can currently reply after closure. Decide when a case is final. |
| 10. Returns | Eligibility uses received quantities. The flow supports handover, same-SKU replacement and settlement references. The demo can invent a settlement reference and generates a fresh request ID per submission. Repeated claims and evidence of settlement need review. |

## 2026-12-11 · Feature 1 decisions

| Round 1 question | User decision | Backend implication |
| --- | --- | --- |
| Q1. Who may represent the business? | Accepted. A proprietor may apply directly. A manager or supplier representative must provide evidence of authorization. | Track the applicant's role and evidence of authority separately from personal identity. |
| Q2. How is the person verified? | Clarified. During **first registration**, open the live camera and verify the person appearing on camera against their NID. The user's comparison was to the experience of registering with bKash. | The target is a live capture during onboarding. The backend needs a verification result tied to this applicant and registration. Provider, trusted photo source, liveness method and retention are open. |
| Q3. What can AI decide about a trade licence? | Accepted. Extract the fields, compare them with the issuer's record where supported, and route missing, unreadable or inconsistent evidence to an admin. | Keep the extracted fields, issuer result and admin decision distinguishable. A clear scan alone is insufficient for automatic approval. |
| Q4. What may pending users do? | Accepted. Pending retailers can sign in, correct documents and browse. Pending suppliers can prepare draft listings. Approval is required to submit orders or publish offers. | Enforce permissions in the API and prevent unpublished drafts from appearing in the retailer catalogue. |

Round 1 also discussed an authorized identity provider, synthetic identities for the demo and manual review when provider access is unavailable. Those were recommendations. The user's Q2 reply established the camera experience and timing. It left the provider and fallback approval policy open. The [BFIU e-KYC reference](https://www.bfiu.org.bd/pdf/regulationguideline/aml/jan082020_ekyc.pdf#page=22) was discussed as a reference for face matching; LenDen's provider access has yet to be established. [BIDA's FAQ](https://www.boi.gov.bd/faq) identifies the local authorities that issue trade licences.

The user requested this running record and a shorter spec in the repository. The next identity decision concerns what an admin may do when the live NID check cannot be completed.

## 2026-12-11 · Identity verification recovery

The user answered “Yes” to keeping applicants pending after either an identity-service outage or a face mismatch and accepted the proposed recovery paths. After an outage, resume the saved application without re-entering business details. After a mismatch, allow a fresh live capture and offer admin assistance if mismatches persist. A successful identity check is required before approval, including after admin review. This resolves the fallback approval question from round 1.

The next round asks whether to require provider-confirmed liveness and a match against a trusted NID portrait, and what evidence LenDen itself should retain. Both decisions are open.

## 2026-12-11 · Live identity check and verification receipts

The user answered “yes for both.” At first registration, the provider must confirm both liveness and a face match against a trusted NID portrait for the applicant to pass the identity check. LenDen retains only a receipt for each attempt with its outcome, timestamp, provider reference when available, and reason where applicable. Selfie recordings and NID portraits are excluded from LenDen storage. Provider selection and the retention period for receipts remain open.

The next questions concern manual evidence for a trade licence when the issuer has no online lookup and evidence that a representative has the proprietor's permission to act. The proposed approval rules await the user's decision.

## 2026-12-11 · Manual licence checks and proprietor authorization

The user answered “yes to both.” When an online licence lookup is unavailable, an admin may clear the licence check after confirming it directly with the issuing office. Record the method, date and what the office confirmed. If the office cannot confirm the licence, the application stays pending. Clearing the licence check satisfies only that part of registration.

A shop manager applying on behalf of a proprietor needs the proprietor's confirmation through an independently verified contact. Contact details supplied solely by the manager require corroboration. The manager must also pass their own live NID check.

Next questions, still open: whether a correction request should identify the specific evidence needed and preserve completed checks, and whether a duplicate licence claim should enter admin review to distinguish an existing shop from an unauthorized claim.

## 2026-12-11 · Corrections and duplicate licence claims

The user answered “yes for both.” Tell the applicant exactly which evidence needs correction. Allow them to replace just that evidence while the application stays pending. Preserve completed checks unless the correction affects them. For example, replacing an unreadable licence photo alone does not require another live NID check.

When a licence is already linked to a LenDen business, send the new claim to admin review and preserve the existing shop's access. Once the proprietor confirms a new manager and the manager meets the identity requirements, give the manager authorized access to that shop. A disputed claim stays pending.

The next round asks which shop operations a confirmed manager may perform and whether the proprietor may revoke the manager's access immediately. Both questions are open.

## 2026-12-11 · Shop manager permissions and revocation

The user answered “yes to both.” A verified, authorized shop manager uses their own login to record sales and damage, place orders, confirm deliveries, and raise complaints or returns. The proprietor controls changes to the shop's registered identity and staff access.

The proprietor may revoke a manager's access immediately. Revocation applies to that shop even during an active session. Past orders and stock movements retain the manager's name in their history.

The next round asks which routine operations a supplier representative may perform and who may change supplier prices and promotions. These permissions are proposals pending a decision.

## 2026-12-11 · Supplier fulfilment and pricing permissions

The user answered “yes to both.” An authorized supplier representative uses their own login to update available stock, confirm quantities and delivery dates, propose substitutions for retailer approval, and assign drivers for their supplier's orders. Changing prices or publishing promotions requires a separate permission granted by the supplier's proprietor.

The next round asks how a new proprietor can complete first registration in the demo while live identity verification and SMS delivery are unavailable. A synthetic verification flow for the demo is proposed and awaits a decision.

## 2026-12-11 · Explicitly labelled demo registration

The user confirmed the synthetic registration flow and added “make sure it states demo.” Display **Demo registration** before a proprietor begins, label the test phone code **Demo code**, and label every simulated outcome and receipt **Demo verification**. Use a fictional identity. Support success, face mismatch with retry, and provider outage with resume. Mark simulated receipts as demo in the backend and accept them only in the demo environment.

## 2026-12-11 · Next registration questions

The user asked whether any questions remain. Two decisions affect the first backend release. Should accounts approved by the older format-only checks complete the new checks before their next trading action? Should receipt retention be configurable, with a production period selected after the provider and applicable requirements are confirmed? Both recommendations await the user's answer. Production provider selection, trusted portrait access and the provider's liveness method are also open.

## 2026-12-11 · Fresh production registration and receipt expiry

The user clarified that existing accounts were demo accounts. Their seeded approval status was for demonstration. Implement production verification for new registrations from the start. The earlier proposal to reverify a legacy production population is closed.

The user requested clarification about receipt retention. The proposed setting controls how long LenDen keeps the per-attempt outcome, timestamp, reference and reason before automatic deletion. A short demo period can illustrate expiry. A production period and the configurable-expiry proposal both await a decision.

## 2026-12-11 · Automatic receipt expiry approved

The user answered “yes go ahead” to automatic deletion of verification attempt receipts after a configurable period. Expiry deletes the attempt details and preserves the applicant's account and current verification status. The 24-hour demo period was an example. The demo and production durations remain undecided.

## 2026-12-11 · Implementation and handoff

The user requested sequential backend work for features 1–10, then a frontend improvement and a repository handoff for teammates implementing 11–16. The implementation uses the existing feature code and a single integrated local release branch. Features 3, 4, 6 and 8 already had substantial behavioral coverage. Their acceptance work focused on regressions and the shared end-to-end scenario.

During implementation, the user confirmed that shops can stock products purchased outside LenDen and assign different barcodes to individual items and cartons. The user also confirmed that retailers save their shop entrance and suppliers confirm the depot. The implementation resolves route stops from those saved entrances.

Implementation defaults for review: the demo receipt TTL is configurable and starts at 24 hours; production TTL is undecided. A signed-in verified proprietor confirms staff access, followed by admin approval of the representative. The road-time adapter accepts an operator-configured OSRM service and uses a visibly labelled distance estimate during outages. Resolved complaints are frozen and further issues can be filed separately. The latter two defaults were presented for feedback.

The team handoff is local. No production credentials, customer documents or live Neon migrations were used. Demo approval and test evidence are recorded separately from production readiness in [spec.md](spec.md).

## 2026-12-11 · Feature 1 Verification progress audit and design lock

The user invoked `/grill-me` against [decision.md](decision.md) and [spec.md](spec.md) after implementing the `2586b91` demo baseline so progress on Feature 1 (Verification) could be reviewed and remaining open branches resolved before updating Features 1–10 and rebuilding the frontend.

**Codebase progress and gaps observed before the interview:**
- Implemented in `2586b91`: `LENDEN_ENV` (`demo`/`production`) separation, registration (`POST /auth/register`), 6-digit HMAC phone OTP (`issue_otp`/`check_otp`), document upload/delete + local Bangla/English OCR (`read_licence`), simulated live identity endpoints (`/verification/identity/demo/{outcome}`) with `IdentityReceipt` TTL sweep (`sweep_receipts`), single-document correction (`correction_document`), duplicate-licence claim linking (`link_claim`), proprietor staff confirmation & immediate revocation (`staff_active`, `operating_account`), `staff_pricing` catalogue/promotion guards, and actor attribution on order/stock history.
- Gaps identified against earlier decisions: no production e-KYC or SMS adapters (`record_demo_attempt` returns 404 and `send_sms` raises 503 outside `demo`); `IdentityReceipt` and `ReceiptOut` omit `reason`; `run_checks` never inspects `licence_read` and `read_licence` extracts no extra fields; `submit` blocks stuck mismatch applicants with HTTP 409 without an admin-assistance path; `AuthPanel` prompts for raw numeric `represents_id`; `REQUIRED_DOCS` forces linked representatives to re-upload `trade_license`/`tin_certificate` with no authorization doc type; no endpoint exists to fix mistyped registration fields or stage post-approval proprietor updates; `BrowsingRetailer` and `ListingSupplier` do not block `rejected` accounts; and `VerificationTab` lacks admin UI for `link_claim`.

| Question | Options discussed | User decision & backend/frontend implication |
| --- | --- | --- |
| **Q1. Production e-KYC & SMS scope** | (a) Provider-agnostic e-KYC + BD SMS adapters; (b) hardcode a specific BD vendor now; (c) keep demo-only stubs. | **Accepted (a).** Build provider-agnostic adapters: a hosted/Web-SDK e-KYC session + signed callback verifier (so selfies/portraits never touch LenDen) and a config-driven BD HTTP SMS gateway (e.g. SSLWireless / Alpha SMS via env config, optional Twilio driver) raising `503` on outage. Resolves the open adapter architecture from *Live identity check and verification receipts*. |
| **Q2. NID privacy & identifier storage** | (a) Keyed HMAC hash / pseudonymous provider subject token only; (b) store raw NID + DOB; (c) store no NID token. | **Accepted (a).** Store only a keyed HMAC hash or pseudonymous subject token returned after e-KYC success—never raw NID numbers, NID images, or portraits. Keep `nid` excluded from stored upload types. |
| **Q3. Multiple shops / repeat NID policy** | (a) Allow same NID across distinct businesses/roles, routing repeat or previously-rejected NIDs to `needs_review`; (b) strict 1-to-1 block; (c) allow freely. | **Accepted (a).** Detect matching NID hashes across accounts and route repeat or previously-rejected NID applications to admin `needs_review` rather than silently auto-approving or blocking legitimate multi-shop proprietors. |
| **Q4. Persistent face-mismatch escalation** | (a) Applicant-triggered admin assistance after mismatch threshold (e.g. 3 attempts), approval still gated on e-KYC pass; (b) auto-escalate without trigger; (c) self-serve cooldown only. | **Accepted (a).** After a configurable mismatch threshold, let the applicant request admin assistance so the case and its `IdentityReceipt` history appear in the admin queue, while still blocking approval until a fresh live e-KYC check succeeds. Resolves the code gap from *Identity verification recovery*. |
| **Q5. Production SMS OTP adapter** | (a) Config-driven BD HTTP SMS adapter (SSLWireless / Alpha SMS + optional Twilio driver) with `503` outage handling; (b) Twilio only; (c) keep 503 stub. | **Accepted (a).** Wire `send_sms` to a config-driven gateway adapter; leave `PhoneOtp` uncommitted/rolled back on `503` so failed sends do not burn cooldowns or quotas. |
| **Q6. Trade-licence OCR enforcement & fields** | (a) Route unreadable/mismatched OCR to `needs_review` in production + parse extra fields (`business_name`, `owner_name`, `expiry_date`), keep demo predictable; (b) block demo too; (c) display-only. | **Accepted (a).** Refines *Feature 1 decisions (Q3)* and *Handoff*: production checks `licence_read` and parses structured review signals; demo avoids breaking fictional-document tests. |
| **Q7. Production issuer lookup vs. admin review** | (a) Optional `LicenceIssuerAdapter` allowing auto-approval only when e-KYC + phone + OCR + issuer API all confirm cleanly, else admin `issuer_method`/`issuer_result`; (b) always manual admin; (c) no adapter. | **Accepted (a).** Supports automated issuer verification where an authority API is configured while preserving mandatory admin `issuer_method` + `issuer_result` confirmation as the fallback. |
| **Q8. Receipt retention TTL durations** | (a) Configurable `IDENTITY_RECEIPT_TTL_SECONDS`, defaulting to **90 days (`7776000`s)** in production and **24 hours (`86400`s)** in demo; (b) 30d/24h; (c) 365d/24h; (d) 24h/24h. | **Accepted (a).** Closes the open TTL durations from *Automatic receipt expiry approved*, and requires persisting `reason` on `IdentityReceipt` per *Live identity check and verification receipts*. |
| **Q9. Representative required documents** | (a) Add `authorization` doc type and require authorization proof + proprietor confirmation for `represents_id`, without re-uploading proprietor's trade licence/TIN; (b) no docs; (c) keep requiring trade licence/TIN. | **Accepted (a).** Aligns `REQUIRED_DOCS` and `ALLOWED_DOC_TYPES` with *Feature 1 decisions (Q1)*. |
| **Q10. Representative linking & proprietor confirmation** | (a) Link via trade licence / verified-proprietor lookup or invite code (not raw `Business.id`) and confirm in-app plus optional SMS/OTP to proprietor's verified phone; (b) keep raw `represents_id` + in-app only; (c) invite-only. | **Accepted (a).** Replaces raw `Business.id` entry in registration and fulfills *Manual licence checks and proprietor authorization* for verified-contact corroboration. |
| **Q11. Corrections & field edits** | (a) Add pending/rejected edit endpoint (names, address, area, `trade_license_no`, `tin`, unverified `phone`), multi-item correction requests, supersede replaced files, and selectively reset only affected checks (preserving passed e-KYC); (b) licence/TIN edits only; (c) immutable fields. | **Accepted (a).** Fixes the missing edit flow and single-`correction_document` limit while upholding *Corrections and duplicate licence claims*. |
| **Q12. Supplier rep permission boundaries** | (a) `pricing_allowed` gates product creation, non-stock edits (`price`/`active`), promotions, and financial return approvals (`refund`/`credit_note`), leaving stock, fulfilment, substitutions, drivers, and complaint replies open; (b) current code only; (c) block substitutions too. | **Accepted (a).** Extends *Supplier fulfilment and pricing permissions* to protect financial return remedies under `pricing_allowed` (or equivalent proprietor grant). |
| **Q13. Post-approval business identity updates** | (a) Verified proprietors (never staff) edit routine details directly; regulated edits (phone via OTP, renewed trade licence/TIN via doc + issuer/admin review) stage without halting active shop operations; (b) flip `verified=False`; (c) immutable after approval. | **Accepted (a).** Implements proprietor control over registered business identity from *Shop manager permissions and revocation* without disrupting active trading. |
| **Q14. Rejected account restrictions** | (a) Block `rejected` accounts from catalogue browsing and draft editing (status check + resubmit/correct only), and distinguish permanent/fraud rejection (keeping NID token flagged) from fixable rejection; (b) treat all reject as terminal; (c) keep current permissive access. | **Accepted (a).** Tightens `BrowsingRetailer`/`ListingSupplier` and prevents permanently barred actors from slipping back in. |
| **Q15. Document storage backend** | (a) Add `DocumentStorage` adapter (local `UPLOAD_DIR` in dev/demo, S3-compatible / Neon Object Storage in production) behind admin auth; (b) local Docker volume only. | **Accepted (a).** Prepares document uploads for stateless/cloud production hosting alongside Neon. |

**Next step requested**: Follow a `/plan` workflow to update the existing 10 backend features step by step (starting with these Feature 1 updates, then auditing/updating Features 2–10) and next build the redesigned frontend.

## 2026-12-11 · Phase 1 & Phase 2 backend implementation (Features 1–10)

Following approval of the implementation plan, Phases 1 and 2 updated the backend across Features 1–10 and verified all migrations and test suites locally:

1. **Feature 1 verification hardening & production adapters (`verification_hardening_0007`)**:
   - Added [0007_verification_production_hardening.py](backend/migrations/versions/0007_verification_production_hardening.py) with `nid_subject_hash`, `identity_mismatch_count`, `assistance_requested`, `permanently_rejected`, `correction_items`, `staff_invite_code_hash`/`staff_invite_expires_at`, `staff_confirmation_code_hash`/`staff_confirmation_expires_at`, `pending_identity_update`, `identity_receipts.reason`, `'authorization'` in `document_type`, `extracted_fields`, and `storage_key`.
   - Implemented provider-agnostic adapters under `backend/app/services/adapters/`: `HttpIdentityProvider` (hosted/Web-SDK session + HMAC-SHA256 callback + keyed HMAC `nid_subject_hash`), `BangladeshHttpSmsGateway` & `TwilioSmsGateway`, `LocalDocumentStorage` & AWS SigV4 `S3DocumentStorage`, and `HttpLicenceIssuerAdapter`.
   - Upgraded [licence.py](backend/app/services/licence.py) (`parse_licence_fields` / `analyze_licence_bytes`) for Bangla/English OCR field extraction (`licence_no`, `business_name`, `owner_name`, `expiry_date`, `expired`), enforced OCR + issuer checks in `production` mode, set default receipt TTLs to `7776000`s (90 days, production) and `86400`s (24 hours, demo), added `POST /verification/identity/session`, `/callback`, `/assistance`, `PATCH /verification/profile`, `PATCH/POST /verification/business-identity*`, `POST /verification/staff/invite`, `POST /verification/staff/{id}/send-confirmation` & `/confirm-otp`, multi-item corrections, permanent rejections, `rejected` account browsing/draft blocking in [auth.py](backend/app/core/auth.py), and `pricing_allowed` gating on `refund`/`credit_note` return approvals in [returns.py](backend/app/controllers/returns.py).
   - Updated demo UI controls in [AuthPanel.tsx](frontend/src/components/AuthPanel.tsx) and [VerificationTab.tsx](frontend/src/components/VerificationTab.tsx) (auto-polling live e-KYC status, mismatch assistance, profile edits, staff invite/OTP, admin `link_claim`, OCR extracted signals, and renewal review).
   - Added local-only [sandbox_providers.py](backend/scripts/sandbox_providers.py) (webcam e-KYC session page, SMS inbox, and `AUTO-*` issuer lookup sandbox) to manually exercise `LENDEN_ENV=production` registration end-to-end without storing biometrics or shipping vendor credentials.

2. **Features 2–10 backend updates (`routing_depot_0008`)**:
   - **Feature 2 (Inventory)**: added `GET /inventory/items/{item_id}/barcodes` and `DELETE /inventory/items/{item_id}/barcodes/{barcode}`, and enriched `GET /inventory/barcode` with item `name` and current `quantity`.
   - **Feature 3 (Catalogue)**: added `GET /catalogue/filters` (`categories`, `service_areas`, `brands`, `suppliers`) and `service_area` filtering on `GET /catalogue/products`.
   - **Feature 4 (Orders)**: exposed `allows_pending_edits` and `allows_pending_cancellations` on `OrderView`.
   - **Features 5–6 (Supplier Catalogue & Policy)**: added `PATCH /supplier/products/{product_id}/stock`, `PUT`/`DELETE /supplier/products/{product_id}/promotions/{offer_id}` (gated by `staff_pricing`), `offers` on `ProductResult`, and proprietor-only `GET`/`PUT /supplier/order-policy`.
   - **Feature 7 (Routing & Depot)**: added [0008_routing_depot.py](backend/migrations/versions/0008_routing_depot.py) (`businesses.depot_lat`/`depot_lng`), `GET /retailer/shop-entrance`, `GET`/`PUT /supplier/depot`, and optional `start_lat`/`start_lng` on `PlanInput` defaulting from the supplier's confirmed depot.
   - **Feature 8 (Delivery)**: recorded `"Driver: <driver_reference>"` actor attribution in `OrderHistory` for driver delivery updates.
   - **Feature 9 (Complaints)**: migrated [complaints.py](backend/app/controllers/complaints.py) and [services/complaints.py](backend/app/services/complaints.py) from standalone engine sessions to the shared `Database` FastAPI session dependency.
   - **Feature 10 (Returns)**: enforced minimum 3-character non-blank `Settlement.reference` validation alongside the `staff_pricing` gate on `refund`/`credit_note` decisions.

3. **Verification evidence**:
   - Full `pytest -ra -q` suite passed (**73 passed, 2 warnings** in 89.80s) against isolated schemas on local PostgreSQL, including new tests in [test_feature1_verification.py](backend/tests/test_feature1_verification.py) and [test_features_2_to_10_updates.py](backend/tests/test_features_2_to_10_updates.py).
   - Full Alembic `upgrade head → downgrade base → upgrade head` roundtrip passed, and FastAPI OpenAPI generated 92 paths. Phase 3 (full frontend redesign) awaits user go-ahead.

## 2026-12-11 · Review of the updated working tree

The user requested a summary of the changes since the demo baseline. A fresh local run on the updated working tree passed 73 backend tests with two dependency warnings in 91.60 seconds. The frontend production build passed, OpenAPI exposed 92 paths, and an isolated database completed upgrade to head, downgrade to base and upgrade back to `routing_depot_0008`. These checks exercised local integrations. Real vendor verification remains a deployment milestone. At review time, commit `2586b91` still pointed to the earlier demo and the newer work was uncommitted.

## 2026-12-11 · Bangla/English frontend & catalogue presentation (`catalogue_ui_0009`)

The user built the redesigned bilingual (Bangla/English) frontend and matching catalogue presentation backend update:
- **Backend presentation fields (`catalogue_ui_0009`)**: added [0009_catalogue_presentation.py](backend/migrations/versions/0009_catalogue_presentation.py) (`products.name_bn`, `products.image_path`), exposed both on `ProductView` ([views/common.py](backend/app/views/common.py), [services/catalogue.py](backend/app/services/catalogue.py)), updated search in [catalogue.py](backend/app/controllers/catalogue.py) to match `Product.name_bn`, updated [test_verification.py](backend/tests/test_verification.py#L407) to assert `catalogue_ui_0009`, and expanded [seed.py](backend/scripts/seed.py) with 6 additional Bangladeshi retail demo SKUs (`DEMO-POTATA`, `DEMO-UTHAN-DAL`, `DEMO-UTHAN-TEA`, `DEMO-SHONAR-OIL`, `DEMO-SHONAR-BIS`, `DEMO-FAZLI`) and `/products/*.webp` assets.
- **Bilingual frontend**: added Bangla-default localization ([locale.tsx](frontend/src/locale.tsx), [bangla.json](frontend/src/bangla.json), bundled `Hind Siliguri` fonts under `frontend/public/fonts/`), local `.webp` product imagery (`frontend/public/products/`), forest-green/paper/terracotta styling in [index.css](frontend/src/index.css), refreshed shell and entry cover in [App.tsx](frontend/src/App.tsx), and wired `/catalogue/filters`, `service_area`, Bangla product labels, and session-persisted multi-supplier cart grouping in [CatalogueOrdersTab.tsx](frontend/src/components/CatalogueOrdersTab.tsx).

## Original product brief · 2026-12-11


$grill-me I am trying to bulilt a B2B website called LenDen, it is a gateway for small retailers in Bangladesh where they can track their inventory, place orders of products of multiple brands in a single click. For suppliers it is a platform where they can publish their products, invoke offers, and ensure secured delivery. Different brand suppliers can post their orders in a single platform, where a retailer can place their order by surfing different products. The delivery of products has to be completly automated no need of calling the delivery person. The supplier will assign a driver, the driver will have a smart mapping system which shows the exact location by looking a good route plan decided by the system to deliver products. The payment has to be completely autonomous and secured. 

We have 16 features:
"1. Business Verification and Secure Account Access: Retailers and suppliers register by providing their business details and required documents. The system verifies their phone numbers and checks submitted information through available verification services. If automatic verification fails, an administrator reviews the application before approving or rejecting it. (I want this to be more secured something like what bkash does of matching NID with face recording and is it possible to ensure a AI machine learning model which checks the trading licencse. If it fails to identify the admin will verify it.)


2.Store Inventory and Intelligent Reorder Alerts: Retailers can manage their product stock by recording purchases, sales, returns and damaged goods. The system monitors stock levels and sales to identify products that need restocking. It then sends alerts and suggests how much to order based on current stock, expected sales and supplier delivery time.(Here I want to keep a inventory where a retailer can track every product in his store and is it possible to use mobile camera to scan barcode and select sale or damaged products feature)

3.Unified Brand Catalogue and Product Discovery: Retailers can browse products from multiple verified brands and suppliers in one place. Each product displays its price, pack size, availability, minimum order quantity and offers. Retailers can search and filter products without waiting for individual brand representatives to visit their shops.(This is a platform where different suppliers will publish their products and a retailer can browse it to see different offers and place orders)

4.Retailer Order Management: Retailers can create orders by selecting products from the catalogue or using reorder recommendations. They can adjust quantities, submit orders and track their progress. The system also allows order cancellation or modification when the supplier permits it.(This is an overlap of the previous feature which allows retailers to make orders according to suggestion or by their own, we need a system where the retailer selects products of different suppliers which gets split automatically to that specific supplier the retailer doesn't have to manually split the order)

5.Supplier Product, Price and Promotion Management: Suppliers can add and update their products, prices, stock availability, pack sizes and delivery areas. They can also create promotions with specific conditions, such as minimum purchase quantities and offer expiry dates. Retailers can view the latest available product information.  

6.Order Fulfilment and Stock Allocation: Suppliers can review incoming orders and accept, partially fulfil or reject them based on product availability. They can update confirmed quantities and expected delivery dates. If a product is unavailable, suppliers can suggest a replacement, which requires the retailer's approval.  

7.Intelligent Delivery Route Planning: Suppliers or delivery coordinators can group orders by delivery area and assign them to drivers. The system suggests efficient delivery routes based on shop locations, delivery schedules and vehicle capacity. Coordinators can adjust routes when necessary. (This is a crucial feature as it requires understanding what I am trying to do ask any question regarding this feature).

8.Delivery Tracking and Proof of Delivery: Delivery personnel can update the status of each delivery, such as on the way, arrived or completed. After delivering an order, they record the delivered quantity, recipient and delivery time. Retailers can track deliveries and report missing or incorrect products.(This feature involves both the delivery person and retailer when a delivery is received there should be interface for the retailer and delivery person to update the delivery status to the system and supplier).

9.Complaint and Dispute Management: Retailers can submit complaints about issues such as missing products, damaged goods, incorrect prices or late deliveries. Suppliers can review and respond to complaints through the platform. The system tracks each complaint until it is resolved or escalated to an administrator.

  10.Returns and Replacement Requests: Retailers can request returns or replacements for eligible products by providing the product, quantity and reason. Suppliers can approve or reject requests and offer replacements, refunds or credit notes where applicable. The system records each decision and updates the related inventory and order information.  


Now all these features are partially implemented and there is a demo frontend as well, you can look at the code to get a context of what has been built.

The work is published in this repo https://github.com/NFS001/LenDen and the database exists here https://console.neon.tech/app/projects/aged-leaf-03887757/branches/br-icy-waterfall-bioxfp3l

Go through everything. There is a integration.md file you can look at it may not updated so ask me any queries you have.


FOR NOW I WANT TO STEP BY STEP FIX EVERY TEN FEATURES BACKEND ONLY WITH THE DEMO FRONTEND LATER ON CHANGE THE FRONTEND COMPLETELY.

There are more six features that are yet to be implemented which are as follows:


11.Automated Online Payment and Supplier Settlement: Retailers can pay order invoices online through an integrated payment gateway. They may pay an advance amount when placing an order and the remaining balance after delivery, if supported. The system verifies payment confirmations and records the payment status. Supplier payments are processed through the payment provider's supported settlement system. (Here I want a suggestion normally in real life a retailer pays a third party an advance amount and once the order is completed they pay the full amount I want this method fully automated).

12.Credit Ledger and Late-Payment Warning Flags: The system records retailer invoices, payment deadlines and outstanding balances. It automatically flags overdue payments and increases warning levels when a retailer repeatedly pays late. Suppliers can view payment records related to their own transactions, while retailers can check outstanding amounts and request corrections.(This a unique feature where if there is a retailer is continously doing late payments there is a flagging system which shows basically how trusthworthy is that particular retailer).

13.Sales Heatmap and Area-Level Demand Analytics: Suppliers can view sales statistics for their products and brands across different areas. A map highlights locations with higher or lower demand, helping suppliers understand where their products sell best. The system protects retailer privacy by showing aggregated area-level data unless individual shops have permitted access.(This is a map which shows the suppliers in which area their products sales is more or less).

14.Invoice Generation and Payment Reconciliation: The system automatically generates invoices that include product details, quantities, prices, discounts, and total amounts. It matches recorded payments with their corresponding invoices and identifies unpaid, partially paid or unmatched transactions. Users can view and download invoices and payment receipts.  


15.Notifications and Activity Centre: The system sends notifications about important activities, including low stock, reorder alerts, order updates, delivery progress, complaints and payment deadlines. Users can view their notifications, check read and unread messages, and manage their notification preferences.

16.Administration, Access Control and Audit Trail: Administrators can manage user accounts, permissions, verification requests and unresolved complaints. The system records important activities, such as stock changes, price updates, orders and payment records, along with the user and time of each action. These records help administrators review disputes and monitor suspicious activities.

    FOR NOW I WANT TO WORK ON THE EXISTING FEATURES THE LAST SIX FEATURES ARE GOING TO BE IMPLEMENTED LATER ON.

"
Tech Stack:
- Frontend: React with TypeScript
- Styling: Tailwind CSS
- Backend API: Python with FastAPI (REST)
- Database: PostgreSQL (self-managed or standard hosted PostgreSQL; no Supabase)
- ORM and Migrations: SQLAlchemy and Alembic
- Development and Deployment: Docker; deploy to a selected hosting provider
- Supporting Services (optional):
  - SMTP Email: Optional order-status and due-date notifications.
  - CSV Import/Export: Built-in support for stock records and reports.

## 2026-12-11 · Bangla-first wholesale UI and local demo catalogue

The owner selected all three recommended choices. Redesign every existing role, starting with the retailer. Open in Bangla and provide an English switch. Combine real Bangladeshi products with permission-cleared photographs and fictional brands with original pack images. InstantMart supplied the forest green, cream and orange colour reference. UCart supplied the local B2B context of distributor ordering and trade offers. LenDen retains its own identity, multi-supplier basket, verification and operating workflows. Medusa and Nectar were declined.

The implementation uses LenDen’s React/Vite frontend and FastAPI backend. Retailers search in either script, filter by category, brand, supplier, area and availability, see the minimum wholesale pack quantity and add goods from different suppliers. Prices use BDT. Supplier ordering packs retain the catalogue unit rules. Piece and carton barcodes continue to serve retailer inventory. Supplier, driver and admin screens share the same language and navigation system. The language preference stays on the device.

The dedicated demo seed now maintains twelve listings across two suppliers. Six additions are PRAN Potata spicy biscuits, Bangladesh Fazli mangoes, Uthan red lentils and tea, and Shonar mustard oil and tea biscuits. Wholesale prices, availability and supplier relationships are fictional. All twelve listings have Bangla names and locally served images. Product records use nullable presentation fields so older and supplier-created listings can still render. Repeat seeding fills missing demo presentation fields while preserving existing stock and order history.

Photograph provenance and reuse terms are available in the catalogue under Photo credits. The PRAN photograph comes from Open Food Facts contributors, and the Fazli mango photograph is by Fozli.com. The other ten images show original AI-generated demo packaging. The local UI preview uses a separate demo PostgreSQL volume.

Design references: [InstantMart](https://github.com/RamtinBabaei/instantmart), [UCart by Unilever Bangladesh](https://www.unilever.com.bd/news/2026/from-mudir-dokan-to-smart-retail/). Asset details are in [product photo credits](frontend/public/products/credits.html).

The retailer basket groups lines by supplier, keeps the current basket in the browser tab when switching workspaces, and reuses the checkout request identifier on retry. Buy again opens an earlier order’s items at current catalogue prices and availability. The API confirms totals at checkout.

Verification on the isolated UI demo included the production frontend build, all 73 PostgreSQL backend tests, and browser checks at 390-pixel width. A retailer searched in Bangla and placed a mixed-supplier order. The supplier and administrator opened each available workspace. An assigned driver signed in with the issued plan ID and OTP and opened the route screen with its shop entrance navigation link. The desktop catalogue was also visually inspected.

## 2026-12-11 · Feature 1 NID face comparison correction

The owner reported that the NID step should actually compare the applicant’s camera image with their NID portrait. Inspection found that the former sandbox accepted an operator-selected success after a camera capture and never read its optional portrait file. The demo now runs an on-device, one-to-one comparison against the chosen sample portrait. It uses the locally bundled face-api.js detector, landmarks and recognition model. A distance below 0.6 is the demo match criterion. That threshold is for preview use only. Neither the pictures nor descriptors are sent to LenDen.

Production delegates liveness and trusted NID portrait access to the configured provider. The backend requires explicit signed confirmation of both checks for the applicant’s active session. The local sandbox cannot issue production success. Existing historical approvals retain their recorded state; prior simulated receipts do not constitute evidence of a live provider comparison.

Browser verification used two public sample portraits with a simulated camera feed. The same-face case matched, the different-face case reported a mismatch, and the camera stream was released. Backend checks covered missing evidence, failed checks, mismatched and expired sessions, provider outage, retry and signed success. Live government-record access was not exercised. The demo model and weights were initially bundled from [face-api.js](https://github.com/justadudewhohacks/face-api.js/tree/a86f011d72124e5fb93e59d5c4ab98f699dd5c9c) with the upstream licence.

## 2026-12-12 · Demo NID comparison upgrade to `@vladmandic/human`

The user noted that single-frame matching against `face-api.js` was strict and asked whether an actively maintained open-source library would improve it. The team selected `@vladmandic/human` (MIT) for the browser demo while retaining the production e-KYC provider contract ([identity_provider.py](backend/app/services/adapters/identity_provider.py)), since client-side open-source face matching cannot establish regulated liveness or verify portraits against Bangladesh's official NID database. [NidComparison.tsx](frontend/src/components/NidComparison.tsx) now loads locally bundled `blazeface`, `facemesh`, and `faceres` weights under `frontend/public/nid-preview/models/` (with histogram equalization and rotation correction), compares the single NID portrait against live selfie frames, and accepts the best frame meeting `human.match.similarity >= 0.5` before releasing the camera.

## 2026-12-12 · UI polish, offer posters, aisle/brand filters & demo seed updates

- **Auto-scanning NID verification & status ([NidComparison.tsx](frontend/src/components/NidComparison.tsx), [VerificationTab.tsx](frontend/src/components/VerificationTab.tsx))**: Opening the selfie camera now auto-scans up to 12 live frames (`350ms` apart) with no manual capture click, stopping automatically on match or displaying a mismatch alert with a **Try again** control. Verified accounts display a `Verified Business` badge, three check cards (Identity, Phone, Missing Docs), and hide demo verification controls.
- **Brand mark, typography & Home Page ([App.tsx](frontend/src/App.tsx), [index.css](frontend/src/index.css), [bangla.json](frontend/src/bangla.json))**: Replaced the header store icon with a custom two-tone `LenDenMark` SVG emblem, self-hosted `Bricolage Grotesque` (headings/wordmark) and `DM Sans` (body/UI with tabular numerals) alongside `Hind Siliguri` (Bangla), updated the hero copy to *"Stock smarter. / Grow faster."* (*সহজ পাইকারি। / দ্রুত ব্যবসা।*), and kept the staggered 3-pack strip (`tea.webp`, `mustard-oil.webp`, `biscuits.webp`).
- **Offer posters, cart, recommendations & aisle filters ([CatalogueOrdersTab.tsx](frontend/src/components/CatalogueOrdersTab.tsx), [AisleFilterStrip.tsx](frontend/src/components/AisleFilterStrip.tsx))**: Replaced catalogue header links with a full-width clickable Offer Poster Carousel (`offer-rin.jpg`, `offer-potata.jpg`, `offer-lime.jpg`) showing crossed-out/offer prices and ending countdown bars (mirrored on product cards); upgraded Order Cart lines with thumbnails, supplier grouping, quantity steppers, and live totals; upgraded Reorder Recommendations and My Orders cards; added `<AisleFilterStrip />` with transparent pastel category clusters (`beverages.png`, `snacks.png`, `pantry.png`, `household.png`) and uniform brand logo chips (`unilever.png`, `pran.png`, `bombay.png`, `uthan.png`, `shonar.png`).
- **Inventory, supplier, tracking & disputes ([InventoryTab.tsx](frontend/src/components/InventoryTab.tsx), [StockEntry.tsx](frontend/src/components/StockEntry.tsx), [inventory.py](backend/app/controllers/inventory.py), [SupplierTab.tsx](frontend/src/components/SupplierTab.tsx), [DeliveryRoutingTab.tsx](frontend/src/components/DeliveryRoutingTab.tsx), [ComplaintsReturnsTab.tsx](frontend/src/components/ComplaintsReturnsTab.tsx))**: Moved interactive Restock Suggestions (with pack stepper and coverage bar) to the top of Inventory; simplified `StockEntry` into `Record movement` and `New product / barcode` modes; extended `/inventory/items` with `category`, `brand`, `brand_id`, and `image_path` to power `<AisleFilterStrip />` in Inventory; separated labelled Supplier Product Details and Promotions (`date` expiry); replaced flat tracking boxes with a connected 4-step milestone timeline; polished Complaints & Returns cards and removed internal `F5`–`F8` labels from UI copy.
- **Demo catalogue & starter inventory ([seed.py](backend/scripts/seed.py))**: Seeded 4 starter inventory items and sales history for `retailer-a@demo.lenden.invalid` (producing 2 active reorder alerts), replaced `DEMO-FAZLI` (`active = false` in existing DBs) with `DEMO-RIN-500G` (`12 × 0.5 kg`) and `DEMO-RIN-1KG` (`6 × 1 kg`) using transparent `rin.png`, updated `DEMO-POTATA` to transparent `potata.png`, and seeded 3 active offers (`DEMO-RIN-12`, `DEMO-POTATA-15`, `DEMO-LIME-10`). Seeded local demo accounts (`admin@example.com`, `retailer-a@demo.lenden.invalid`, `retailer-b@demo.lenden.invalid`, `supplier-a@demo.lenden.invalid`, `supplier-b@demo.lenden.invalid`) use the configured `LENDEN_DEMO_PASSWORD`.

## 2026-12-12 · Discrepancy review and implementation order

The user requested a review of both files, recommendations on discrepancies, then implementation with registration, demo improvements and handoff recorded here. This entry supersedes earlier ID-based linking, reusable invite and fixed-frame camera notes. The local pre-change checkpoint is `checkpoint/lenden-20261212` (`7c3c229`). Work remains on the feature branch.

### Registration and recovery

1. Choose retailer or supplier and proprietor or representative. Enter business and applicant details, address, area, phone, licence, email and a password of at least 12 characters. Suppliers must enter TIN.
2. Representatives choose exactly one link method. Use a seven-day, single-use invite or the proprietor’s verified phone. Both require matching role and licence. Successful registration consumes the invite. Public registration rejects raw business IDs. Linking alone grants no staff access.
3. Sign in and open Business verification. Verify the applicant’s own phone and complete identity verification. In demo use the displayed code and sample portrait. In production use the hosted provider. Resume after interruptions, request assistance after repeated mismatches and complete a fresh check before approval.
4. Proprietors submit a trade licence and supplier TIN evidence where required. Representatives submit authorization, obtain proprietor confirmation and await administrator approval. Supplier pricing permission requires a separate proprietor grant. Reviewers may request specific corrections.
5. Use a new application to demonstrate onboarding. Existing verified demo accounts skip identity capture. Use fictional data only.

Lock and consume the invite in the successful registration transaction. Preserve internal business links and historical attribution. Keep saved details through provider outages. A reviewer cannot substitute for a successful identity check.

### Demo camera

Demo comparison runs locally with @vladmandic/human. Choose a single-face sample portrait and open the camera in even light. Follow progress from 0 to 3. Establish a centered, eyes-open baseline, then close and reopen both eyes and turn slightly in the prompted random order, returning to center between actions. Within 30 seconds each accepted step requires similarity ≥0.50. Four clear readings below 0.45 before a baseline can record a mismatch. Inconclusive scans prompt review and retry locally without a failed receipt. Only the outcome goes to the demo API. These gestures cannot authenticate an NID or prove liveness. Validate on representative devices and consented examples before changing thresholds.

### Features 2–10 and demo operations

Expose pack-specific barcode listing and removal, supplier order policies, stock-only edits, offer management, confirmed depot and saved entrance loading. Preserve supplier-split checkout, partial fulfilment, driver proof, disputes and returns. See the feature table in [spec.md](spec.md).

Run the isolated demo stack. The demo banner distinguishes simulated services. Select one of five accounts to fill its email and enter the configured password. Demonstrate a new application and provider outage first, then shop across suppliers, process orders, save both route endpoints, sign in as a driver with plan ID and OTP, and confirm or dispute actual quantities.

An admin can confirm **Restore demo stock and offers** (POST /admin/demo/reset) to restore the four starter inventory balances and renew three sample offers. Adjustments appear as demo_reset movements. This preserves orders, sales history, applications and other user records, so alert totals can change. Use a fresh isolated volume for a completely clean walkthrough. Migration 0011 blocks downgrade while reset movements exist.

### Verification and handoff

74 backend tests passed on isolated PostgreSQL after updating two tests that assumed empty demo shelves. Select the received item explicitly and isolate the two-product budget scenario from other seeded stock. Alembic upgraded to head, downgraded to base and upgraded again to demo_adjustment_0011. OpenAPI exposes 93 paths.

Share both files and the API contract with teammates for features 11–16. Keep payment references separate from order and settlement IDs. Real e-KYC, SMS, issuer lookup, field routing and physical camera and barcode validation remain deployment work. No live payment integration or external publication in this change.

### Browser review and demo fixes

The supplier depot must be confirmable before creating any route. Place its confirmation by the coordinates. Load saved entrance and depot pins, and keep the driver's directions linked to the shop entrance. Wait for account status before showing workspace tabs so a delayed response cannot undo a navigation click. Barcode lookup displays product, balance and pack units. The retailer can assign and remove a carton barcode independently of the piece barcode.

Default a representative's first document to authorization. Show initial submission and correction controls only during editable application states. Approved proprietors can stage licence and 12-digit TIN changes, upload renewal evidence through the dedicated endpoint and see the simulated phone-change code in demo. Keep business and owner name and address corrections available to applicants. Each successfully uploaded file leaves the staging list so a later failure does not repeat earlier uploads.

For a staff demo use Retailer A, generate an invite, then register a separate applicant with licence `TL-DEMO-RETAILER-A`. Confirm in-app as proprietor. Use an independently phone-verified proprietor for phone lookup. Seeded accounts represent approved businesses for demonstrations and do not establish real NID verification.

**Results on December 12.** All 10 [Playwright tests](frontend/e2e/demo.spec.ts) passed in Edge, including mobile supplier-split checkout, supplier policy and depot, admin restore, driver OTP navigation, barcode and offer lifecycle, registration, outage recovery and proprietor renewals. Synthetic video and landmarks exercised uncertain matches, mismatch, blink and turn. The installed model independently rejected a faceless image. No physical face or live provider assessment was performed. Build passed with a bundle size warning. Lint returned 26 warnings, and pytest reported two dependency warnings. [spec.md](spec.md#browser-regression-checks) records the reproduction steps. Browser tests write to a separate demo database. Keep preview credentials outside version control.

## 2026-12-12 · Product-specific stock and inventory refinement

The retailer requested piece sales for Potata and weight sales for rice, plus a small Impeccable UI refinement. Previously inventory labelled everything as pieces and the movement input truncated decimal values.

- Store a selling unit on products and balances. Default to pieces, with explicit kg and litre options for loose goods. New supplier listings pass their unit to received stock. Preserve legacy counts and avoid guessing from arbitrary pack names. Only the seeded 5 × 1 kg rice listing has an explicit one-to-one migration. Keep supplier unit definitions fixed per SKU.
- Migration `inventory_units_0012` uses exact decimals for balances, movements and barcode amounts. Reject invalid precision, fractional pieces and overdrafts. Block downgrades that would round fractional data. Keep deliveries, return claims and supplier pack counts whole. Compute restock suggestions from the measured sales history.
- Preserve the bilingual cream and green workspace. Put searchable product rows, images, on-hand quantities, unit selectors, inline feedback and sale/damage actions above the stock entry form. Keep restocking and category controls expandable. Check English and Bangla at desktop and phone widths.
- Add 25 kg of store-managed loose rice to Retailer A once. The four-item demo reset leaves this balance alone. The existing five balances, eight accounts and six orders were preserved on the primary demo at port 5173, after a verified PostgreSQL backup.
- 76 backend tests and 11 Playwright tests passed. The suite covers 250 g sales, 750 ml purchases, fractional piece rejection, barcode precision, overselling and reordering after a partial kg sale. The isolated migration round trip and frontend build passed. The browser tests ran on a separate database.

## 2026-12-12 · Aisle filters and delivery receipt polish

The user reported clipping on the first filter, repeated images, missing logos, duplicate Rin and Unilever filters and incomplete All products behavior. The user also requested a simpler way to receive deliveries into stock.

- Use inset selection borders and consistent tile dimensions. Apply the same full reset to both All products controls. Show only relevant brands and remove synthetic brand shortcuts without listings. Group the two demo Rin products under Unilever during seeding and retire the previous Rin selector when unused. Keep product names searchable. Add separate cooking oil, rice, lentil and tea images, original marks for demo brands and distinct Rin pack photos with [source credits](frontend/public/products/credits.html).
- Replace manual line and product ID fields with a retailer-scoped delivery list. Join allocations, proof and receipts by line and product. Validate reported limits, prompt before the final count, and show shortages, stock updates and order-filtered receipt history. Preserve the existing receipt write API.
- 77 backend tests and 13 Edge tests passed. The browser receipt scenario used simulated responses and the backend suite exercised persisted receipts. Five focused backend tests passed again after the legacy brand cleanup. Verified the primary session on 5173, both Unilever SKUs, all six stock balances and the saved receipt for order 6. No new receipt was posted on the primary database.

## 2026-12-13 · Retailer navigation, cart and order history

- Retailers requested direct access to My Orders and My Cart without scrolling through the catalogue. Keep the sidebar visible while scrolling and pin the horizontal navigation and cart shortcut on small screens.
- Use separate #catalogue, #cart and #orders pages with browser history and session cart persistence. Show the pack count in navigation. Group lines by supplier and keep the checkout summary beside the cart on desktop and above it on mobile.
- Open My Orders after checkout. Show status filters and expandable order details, with tracking, permitted changes and Buy again. Buy again opens My Cart for review.
- All 14 Edge tests passed on an isolated demo stack. Checked desktop and mobile layouts including Bangla and long supplier names. No schema or primary demo data changes.

## 2026-12-13 · Catalogue, stock and delivery details

- Use Aesop and Lightfield as references for restrained product information and compact badges. Preserve the existing palette, photos, sidebar, sign-in and My Orders.
- Move search and filters ahead of a shorter offer banner. Label prices by supplier pack and align minimum and available quantities. Right-align stock balances and use one amber chip per low-stock row.
- Match secondary actions, Refresh, fields and multiline issue descriptions across deliveries and returns. Stack tracking steps on phones. Proof sets order status to delivered and delivery stage to delivered_in_inspection. Show the latter as Delivered, awaiting inspection with an amber clock in tracking. Reserve the green delivered step for an explicit delivered stage. No new backend transition was added.
- All 15 Edge tests passed on the isolated demo, including simulated tracking responses for both final labels. Checked mobile and desktop layouts. No primary database changes.

## 2026-12-13 · Supplier work queues and admin review

- The seed intentionally enables demo trading without simulated identity, phone or document completion. The verification page now distinguishes demo access from the individual checks for suppliers and retailers. No trading rules or verification records changed.
- Keep the palette and sidebar. Lead with Incoming Orders, an amber count from the pending query total and Review order. Summarize the collapsed policy and open creation or promotion forms on demand.
- The routing backend checks date, area and capacity. Leave the initial date blank, prefill on selection and disable submission with guidance for empty or invalid selections. Keep the selected pack count beside the route action.
- Show complaint and return empty states after loading. Use Enter complaint ID. Scope the decision reason and remedy to the selected pending return and reset them when changing cases.
- Keep admin review in two panes. Show Needs review and No applications awaiting review. Present the required checklist above decisions and clear decision fields between applicants. Admin details currently include submitted files only, so the UI mirrors the backend document rules. Keep production issuer confirmation for renewals.
- All 18 Edge tests passed on the isolated demo stack. The route, return and admin cases used simulated responses. The extended admin test passed again after adding the production renewal check. The production build passed and lint reported 27 warnings. No primary database writes.

## 2026-12-13 · Demo sign-in

- Preserve the split layout, two-color headline, forest-green hero and tea, mustard oil and biscuit photography. Remove the generic feature badges. Use “Order from multiple suppliers, track deliveries, and manage your shop’s stock in one place.”
- Lead the sign-in card with Try the demo in demo mode. Show Retailer, Supplier and Admin in one row. Keep Retailer B and Supplier B inside More demo accounts. Selection fills only the email. Keep password entry and sign-in explicit, with secondary registration and driver login actions.
- Show the destination language and use a compact Demo mode badge when signed out. Share the registration mode response between the header and the form. Keep the signed-in demo strip and admin restore action.
- Checked English and Bangla at desktop and mobile sizes down to 320px. All 19 Edge tests passed on the isolated demo stack, including a simulated production registration mode. The build passed and lint reported 26 warnings. No primary data changes.

## 2026-12-13 · Prototype sign-in critique follow-up

- The team presents the prototype. Exclude F1 from the implementation scope by request. Keep manual password entry, with no public credentials, access request or self-service sandbox.
- Address F2–F4 and F6–F9 with Bangla digit conversion, labelled fields, blank business details, validation feedback, focus restoration, larger controls and removal of stale passwords when switching roles. Retain only the previous email for restoration.
- Address F5 and F10–F12 with tighter mobile spacing, a supplier-specific description, a loading state before the form and balanced bilingual helper copy. Preserve the original hero and all three photos.
- Checked widths from 320 to 1440 pixels. At 390 × 844 the bottom of Sign in moved from 876px to 786px in English and Bangla. Shorter displays may still need scrolling. A simulated unavailable mode lookup kept sign-in enabled without showing demo accounts.
- All 22 Edge tests passed on a fresh isolated stack. The previously reused test database had reached the eight-document cap. The build passed with the existing chunk-size warning and lint reported 26 warnings. No primary database changes.

## 2026-12-13 · Guided face movement in demo verification

- Replace the eye-close exercise and numeric footer with a progress ring around the circular selfie preview. Give English and Bangla directions above the camera, with arrows for the user's right, left, up and down. Ask the user to look straight ahead after each movement.
- Measure head angles relative to a centered starting pose. Require two consecutive qualifying frames per position. One initial position plus four movements and four returns fill the ring in nine increments. Allow 45 seconds for the longer sequence. Closing the camera cancels the attempt and resets progress.
- Retain the existing sample portrait comparison and threshold, single-face and lighting checks, local retry for inconclusive scans and outcome-only demo API. The movement sequence is a prototype interaction. Production liveness and official NID verification remain with the configured provider.
- All 22 Edge tests passed on an isolated demo stack. Synthetic camera frames covered wrong turns, cancellation, retries, mismatch and all nine progress increments. The bundled model rejected a sample without a face. Checked the English and Bangla ring at 390px. Real camera movement accuracy remains unverified. The production build passed and lint reported 26 warnings.

## 2026-12-13 · PDF portraits, registration maps and Shop ID lookup

- The user requested PDF support for the demo NID comparison and a registration location that fills in when a supplier enters a Shop ID. Keep the cream and forest-green design and provide English and Bangla controls.
- Accept JPEG, PNG and unlocked PDF files up to 10 MB. Load PDF.js and its worker on demand in the browser. Render one page at a time, let the applicant choose a page and optionally drag a crop, then pass the resulting image to the existing face comparison. Reject unreadable files and allow a retry. Only the comparison outcome goes to LenDen. Official identity checks remain with the hosted provider.
- Proprietors can confirm the shop entrance or depot during registration or later in Deliveries. Representatives cannot set the business location when registering. Store the validated latitude and longitude in existing business columns. No migration, verification status change or data reset is required.
- Use Leaflet with OpenStreetMap tiles. GPS requires permission. Tap the map, drag the marker, paste decimal coordinates from Google Maps or explicitly search for a public place in Bangladesh. Search forwards the term to Nominatim, and tile requests expose the viewed area to the tile service. Avoid personal details in search. Coordinates can be entered when tiles or lookup fail. Google Maps links open the selected point and driver directions.
- The demo search proxy caches 128 queries and limits uncached requests per process. Configure LENDEN_PLACE_SEARCH_URL and VITE_MAP_TILE_URL for alternative services. Review provider capacity, attribution and shared rate limits before scaling beyond a single worker.
- The retailer sees a Shop ID such as LD-R-0002. Supplier Deliveries accepts this code or numeric ID and displays the matching entrance, address and eligible orders already returned for that supplier. There is no public shop directory. Selecting orders stays explicit. The route form requires a depot and all selected entrances. The server reads saved shop coordinates when planning.
- Verification used an isolated demo database. All 80 backend tests and 24 Edge tests passed. Checked live Dhaka tiles, a public Gulshan lookup and a seeded supplier’s LD-R-0002 preview. Automated tests use simulated GPS, fixture orders for filtering and a synthetic multipage PDF. They do not establish physical GPS accuracy, actual driver navigation or government identity verification. Production build passed with a bundle size warning. Lint reported 26 warnings and pytest reported two dependency warnings.

## 2026-12-14 · Feature 7 driver registration and suggested routes

- Suppliers and active supplier coordinators requested optional recommendations for nearby shops, drivers and pickup size. Keep manual order selection, priority, resequencing and reassignment. The delivery screen now previews numbered stops and pack utilization with English and Bangla controls.
- For the first release, use a 5 km radius from the first shop, one area and day, and one booking per driver and their registered vehicle per day. Work from the depot and add nearest eligible stops within capacity. Pick the smallest fitting available vehicle. Booking locks and a unique driver/date constraint protect concurrent assignments. These are daily estimates in packs. Orders have no appointment windows or physical volume data. Road-time optimization requires OSRM. Map previews show straight-line estimates.
- Drivers register through a supplier invitation and separate SMS code under Driver login. Collect the driving licence, name, expiry, plate, vehicle type and capacity. Store evidence through the private document adapter. Admins review and approve or reject with a reason. Approved phone, licence and plate identifiers are unique. Supplier availability controls affect future assignments. Use a fresh invitation after rejection or expiry.
- Registration and registered-driver login codes expire in ten minutes with five attempts. Production sends codes to the driver by SMS. The driver session is plan-specific for 24 hours and reassignment invalidates it. Legacy free-text assignment and direct token issuance are limited to unregistered demo plans. Production driver identity relies on phone possession and manual evidence review. No official licence lookup or biometric verification is claimed.
- Applied driver_fleet_0013 locally and added three fictional drivers without resetting any orders. Supplier A had a two-pack Dhaka delivery on 15 December. The planner chose the 40-pack mini pickup with an estimated 2.2 km leg. The 100-pack covered van was also available.
- All 84 backend tests and 25 Edge tests passed. A mobile test created two shop orders and exercised registration through dispatch. Tested the migration in both directions in isolation. Production SMS was simulated. Physical transport, live SMS and licence authenticity were not field-tested. Frontend build passed with a bundle size warning. Lint reported 26 warnings and pytest reported two dependency warnings.

## 2026-12-14 · Shop-based dispatch and persistent driver accounts

This decision supersedes the earlier depot, plan ID login and driver OTP instructions for Features 7 and 8.

- The user asked for one clear delivery workflow. **Deliveries → Ready to assign** offers nearby shop groups and manual selection. Both paths use one review form. **Assign & notify driver** opens the saved route in **Assigned routes**, which also provides manual sequencing, optimization and reassignment. The supplier can invite and manage drivers from the same planner.
- Only confirmed shop entrances are route points. Removed depot registration, settings, API and dependencies. Historical database columns remain for compatibility. New routes store the first shop as the starting coordinate. The first leg from a driver's actual location is handled by navigation.
- The previous optimizer could repeat an unchanged order without visible feedback. Try each possible priority-compatible starting shop and compare total cost with the existing priority-preserving order. Use OSRM durations when available and straight-line distances otherwise. Show the result beside the map and explain single-stop routes. The heuristic does not guarantee a global optimum.
- Drivers sign in using their phone and an Argon2-hashed password. The private registration invitation is delivered to the invited phone in production, lasts 24 hours and is consumed once. Licence uploads and admin approval remain required. Existing profiles without credentials can be reinvited for first-time activation. Five bad passwords trigger a 15-minute lock. The new 24-hour driver session cannot be used as a business session. The supplier cannot issue driver tokens or sign in on the driver's behalf. Business verification OTP is unchanged.
- Each assignment and reassignment writes an unread notice atomically with the driver change. Production also attempts SMS and reports failures to the supplier. The visible driver screen refreshes every five seconds and on return, displaying order loads, numbered shops, directions and proof actions. Former drivers lose access on the server at reassignment. No background browser push service is required.
- Applied driver_accounts_0014 to the local demo without reseeding. All six orders, two plans and three demo drivers remained. Confirmed the December 15 Dhaka assignment for Sadia Akter using demo phone 01700000002. An earlier completed plan with no registered driver remains in supplier history. The isolated migration roundtrip restored all three sample accounts.
- Verification passed with 86 backend tests and 25 Edge tests. Separate mobile supplier and driver sessions covered assignment alerts, load details, notice acknowledgement, optimization, unchanged results and reassignment. Tested a three-shop detour, priority ordering, activation, account lockout, and simulated SMS success and failure. Live carrier delivery and real road conditions remain unverified. The build passed with a bundle-size warning, lint reported 26 warnings and pytest reported two dependency warnings.

## 2026-12-14 — Separate work queues, CSV exports and profile pictures

The requested split keeps orders apart from catalogue maintenance and complaints apart from physical returns. The user chose both daily tools and exports, with optional pictures, initials and later replacement or removal. Keep LenDen’s existing fonts, cream surfaces, forest-green actions and bilingual navigation.

- Incoming Orders opens first for verified suppliers. Pending work is the initial filter. Show shop details, requested totals and a stock-based fill action with manual confirmation. My Products adds category, stock, availability and offer filters. Duplicate copies product details into an inactive form with a blank SKU and zero packs to avoid duplicating stock.
- Complaints and Returns use independent searches, counts, filters and role-specific next steps. Keep admin review scoped to complaints. The receipt picker excludes other retailers and subtracts previous non-rejected claims. Continue validating quantities on the server.
- Export the current selection in display order, across loaded pages. Use quoted UTF-8 CSV with a byte-order mark, double embedded quotes and guard spreadsheet formula prefixes. Disable empty exports.
- Use a private per-account thumbnail, separate from NID images, camera checks and driver licences. Add nullable photo columns with migration `profile_photos_0015`. Keep only an oriented square JPEG. Do not reuse identity evidence as a profile image. A compact mobile avatar opens the same editor as the desktop sidebar.
- Ran the full backend suite on disposable PostgreSQL 17. All 89 tests passed with two dependency warnings. Coverage includes separate driver and account credentials, optional photo registration for retailers and suppliers, invalid data, replacement and deletion, and receipt ownership and remaining units after a claim.
- All 27 Playwright tests passed in Edge against a freshly seeded isolated demo. Checked product duplication and export, order quantity filling, return review, complaint search and filtered CSV with a simulated formula-like description, profile persistence after reload, removal, and a driver invitation with separate photo and licence uploads. The production frontend build passed with a chunk-size warning. Lint reported 26 warnings.
- Rolled back 0015 to 0014 and reapplied 0015 on a disposable database. Downgrading removes stored thumbnails. Upgraded the existing local demo without reseeding and verified health, supplier login, the profile response and 104 OpenAPI paths. Checked the responsive layout in English and Bangla at 390 pixels.

## 2026-12-14 — Merge the two Module 3 branches and simulate Feature 11

- Combined bb38bbf (analytics and invoicing) with 4d12b1f (ledger, inspections and overlapping invoice work) on a82c5f2. Retain current registration-mode isolation, staff accounts, profile pictures, route assignment by registered driver ID and the new navigation. Update the old test fixtures that assumed driver OTP, depot coordinates and no seeded sales. Keep independent inspection agents separate from drivers.
- The linked Neon branch exposed only Neon Auth tables in neondb. No shared data, configuration or roles were changed. Use local disposable PostgreSQL for tests. Existing main upgrades from profile_photos_0015 through module3_analytics_0005, module3_invoicing_0006 and ledger_0007. Alembic follows down_revision, not filename order. Do not reuse a database stamped by a standalone teammate branch without comparing its schema to main.
- The user chose a simulated gateway with a 14-day balance deadline. The deadline comes from credit_policy.py. It is a LenDen credit term. Bangladesh Bank describes delivery confirmation before release in [section 8.8](https://www.bb.org.bd/pub/quaterly/finstab/fsar_apr_jun2021.pdf#page=49) and provides background on advance collections in [its 2024–25 annual report](https://www.bb.org.bd/pub/annual/anreport/ar2024-2025.pdf#page=173). These sources do not establish a universal B2B balance deadline or prove that a particular provider supports marketplace escrow.
- Use POST/GET /demo/orders/{order_id}/payments for the simulation. Only demo-mode retailer sessions can submit outcomes. Store test_confirmed or failed records, track simulated release using reconciled_at and display a separate test balance. Retain existing official invoice and verified receipt logic. Never promote test records to verified payments. Before live integration confirm provider escrow, submerchant onboarding, split settlement, delivery evidence and refund terms. Verify provider reference, amount, currency, merchant and outcome server-side following the selected provider's protocol, such as [SSLCOMMERZ order validation](https://sandbox.sslcommerz.com/doc/v4/order-validation.html).

## Module 3 integration checks · 14 December 2026

- On isolated PostgreSQL, 128 of 129 backend tests passed on the full run. The catalogue snapshot omitted the added supplier reputation object. Updated the expected full response and reran the verification, simulated payment and credit migration files, with all 21 tests passing. All 129 tests have passing results across runs. Two dependency warnings remain.
- All 29 Edge tests passed together after a fresh seed. The walkthrough placed a retailer advance, dispatched a registered driver, recorded proof, signed in as a separately provisioned inspection agent, confirmed receipt as retailer, released the advance, simulated the balance and displayed the invoice. A mocked area response checked suppression and mapping. Live payments, refunds, payouts and shared Neon migrations were outside this test.
- Production frontend build passed with a chunk-size warning. Lint reported 33 warnings. OpenAPI exposes 138 paths. The latest remote main deletion of integration notes was preserved.

## 2026-12-15 — Checkout, receipt, cash and credit

- Preserve existing logins, data and old order history. Require manual sign-in. Remove shortcuts and presentation banners. Use customer-facing store names and readable order and delivery references. Keep explicit test notices where users could mistake a simulation for a real payment or identity check.
- Snapshot supplier terms on each order. Calculate online amounts on confirmed quantities. Allow five methods as described in spec.md. Keep the simulator isolated from verified accounting. No SSLCOMMERZ merchant credentials are available. Prepare blank backend settings and validation checks only.
- Cash remains with the driver until handed to the supplier. Record separate driver and retailer statements, supplier acknowledgement and admin review history. Never route cash through a simulated escrow account.
- Use proof plus retailer confirmation for ordinary deliveries and independent inspection for exceptions. Expose role-scoped order details and English and Bangla invoice copies. Preserve existing test balances separately on older orders.
- Show the reason for credit warnings and recovery progress on the profile. Apply rolling penalties, a five-payment recovery rule and a credit-only restriction. Keep financial details accessible only to the relevant parties.
- Upgrade Alembic to payment_terms_0016. Preserve existing orders with the legacy flex method. The new flow is scoped to local development pending provider onboarding.

## 2026-12-15 — Retailer workspace and invoice readiness

- Put compact stock entry, barcode capture and lookup first. Place inventory search and filters before restock suggestions and stock lines. Let the retailer choose payment terms on suggested reorders too.
- Keep the existing palette. Reduce account height and navigation spacing on short laptops. Give the sidebar a viewport limit that leaves room for the header, with independent scrolling and keyboard access on shorter displays.
- Pair the score with a shield or warning icon, a label and a colored meter. Active severe overdue debt overrides the score color.
- Replace the old invoice-generation shortcut with a review of driver proof. The same receipt eligibility check drives the status and the actual confirmation. Continue requiring independent review for exceptions.

## 2026-12-15 · Grocery workspace and payment balances

The local presentation uses fresh PostgreSQL and uploads volumes, keeping the old volumes offline for recovery. Previous orders are excluded. Two named stores and eleven company accounts replace generic identities. Each supplier has a logo and its own driver. Catalogue labels can differ from the supplier company, such as Fresh from Meghna Group. Preserve company names, pack counts, photographs and indicative prices in backend/scripts/grocery.json. The accounts have no affiliation with these companies.

A released local payment or matched cash reduces the displayed invoice and ledger balance once, including older flexible orders. Held advances do not count twice when released. The payment form reloads the remaining amount after each successful submission. Remove prototype notices and login hints from presentation screens. Keep provider isolation and test flags in storage. No live provider transfers are enabled.

## 2026-12-15 · Feature 13, Phase 1

The user chose Option A throughout and authorised Phase 1. Retain Leaflet and OpenStreetMap, with switchable heat shading and clickable neighbourhood markers. Keep individual sharing opt-in under the retailer profile. Show suppliers only their own products. Use shop-recorded unit sales and Bangladesh calendar dates. Orders, deliveries, damage and stock receipts do not represent consumer sales.

The two existing shops use Banani and Gulshan. Add three local retailers per supported Dhaka neighbourhood with deterministic inventory movements over 90 days. Preserve existing orders and opening balances. The local seed skips existing fixture emails. A pre-change backup is outside the repository.

Registration uses a local nearest-centre suggestion within 2 km and lets the retailer correct it. This avoids transmitting the shop pin to another service. It does not establish official boundaries. Business.area remains the confirmed neighbourhood. Historical aggregates use the current area of the shop. The colour scale is relative to the highest visible sales total under the current filters.

Phase 2 retains the approved choices for comparison charts, automatic sales insights, area-specific offers with server-side eligibility and best discount selection, and campaign performance tracking. Do not infer revenue from unit sales or present a change in sales as proof of campaign impact.

## 2026-12-15 · Feature 13, Phase 2

The supplier can turn neighbourhood sales into an offer from the map or My Products. Use the retailer's registered area on the server. An empty target list covers all areas. Pick one or more supported Dhaka neighbourhoods for a local campaign. Use Dhaka dates, enforce the minimum in wholesale packs and give the highest eligible discount with the earliest offer breaking ties. Validate the price again during order submission. Existing accepted order prices remain snapshots. Once a targeted campaign starts, keep targeting and terms fixed, permit changes to the end date and retain results after stopping it.

Sales trends default to 30 days. Compare up to three neighbourhoods and inspect daily sales, previous-period changes, current offers and units per shop. Insights describe the recorded data, without forecasts or causal claims. Enforce the two-shop rule independently for each area, product, day and comparison period.

Separate wholesale uptake from consumer sales. Match order lines by stored campaign ID. Measure retail sales of the product across the target area during elapsed campaign time and an equal preceding interval. Only compare neighbourhoods meeting the reporting threshold in both windows. Existing promotions without a known start have no retrospective campaign report. The new setup does not publish campaigns automatically.


## 15 December 2026 — Area offers, notifications and administration

The reviewed remote tips of main and sabik/module-3 both pointed to 00549858. There was no unique module commit to merge. Build Features 15 and 16 independently on the current payment, neighbourhood and offer model. Preserve the existing review and complaint workflows.

- An offer code identifies the promotion on the product. The title (previously Label) is what retailers see. Both are suggested from the selection, with editable alternatives and a retailer preview. Choosing an area does not publish anything. Discounts continue to apply automatically at checkout.
- Show retailer and supplier updates in the header bell, five recent items, a searchable Activity centre and optional in-browser sound. Profile and the bell share the same settings. Security messages remain on. The sidebar uses the larger of unread updates and tracked pending tasks for a page to avoid adding the same order twice. Green indicates information, amber an action and red an urgent issue. Reading a message does not complete a pending order.
- Write notifications and the allow-listed event history with the business change. Deliver updates in the signed-in browser using an authenticated event stream and periodic refresh. Check stock, scheduled offers and invoice deadlines once a minute. Use Dhaka dates, current outstanding balances and deduplication keys. Remind at three days or less, today, overdue and more than a week overdue. Suppliers see overdue reminders for their own sales.
- Admin starts at Overview. Keep separate queues for business applications, drivers, escalated disputes and payments. Users & permissions supports suspension, reinstatement, signing out sessions and editing delegated staff rights. Require a reason and confirmation. Access changes invalidate sessions. An owner change also signs out linked staff and drivers. Business role and ownership are preserved.
- Activity log records actor, time, record and selected changes. A database trigger blocks updates and deletes on audit rows. Store flag reviews separately. Review repeated failed sign-ins (five in a day), repeated cancellations, complaints or corrections (three in a day), stock movements of at least 100 units, price changes of at least 25% and disputed cash. These are review prompts. No automatic account suspension. Do not record passwords, identity images, documents or raw request payloads in audit data.

## 16 December 2026 — Shorter NID portrait comparison

Supersede the 13 December sequence of four movements and four returns to centre. For the browser prototype, use a front-facing baseline, a small upward chin movement relative to that baseline and a steady hold. Show a small face guide, a circular indicator and the percentage of capture completed. Keep the percentage steady through short interruptions, but require an uninterrupted final hold. Preserve the similarity, framing, one-person and lighting checks. An expired-session response gives one sign-in instruction. Neither a scan percentage nor a local face match confirms official identity.

The public [bKash registration guide](https://www.bkash.com/en/page/open-new-account) describes capturing a face picture without documenting an exact gesture. The chin lift is a LenDen design choice. The live identity provider flow stays separate.

The review covered the original sixteen requirements against isolated databases. The initial review identified conflicting stock notifications for fractional units and suspended suppliers. Keep presentation data and real identity documents separate.

## 16 December 2026 — Presentation fixes and deployment

Require at least ten seconds of usable capture. Count two seconds facing forward and eight seconds after a slight chin lift, with a steady final second. Pause on invalid frames. Keep a 45-second timeout, one illustrated prompt at a time and a percentage inside the ring. Start loading the local model on file selection. Official NID checks and money movement remain production work. No gateway or live identity credentials were added.

Share restock calculations between inventory and notifications. Remove stale warnings from unread counts when suppliers lose eligibility. Refresh changed pack advice without sending a duplicate. Exercise fractional thresholds, whole pieces, supply limits, suspension and brand approval against isolated PostgreSQL.

Add an authenticated daily production job just after midnight in Dhaka for receipts, deadlines and activity, even when nobody opens the inbox. Retain the existing inbox refresh and local worker. No schema or seed change is required. The hosted presentation keeps its existing database. Use a local API override to avoid forwarding registration to an outdated server on port 8020.

Load workspace screens on demand, cancel queued page loads on navigation and use current state in subscriptions. Separate the language provider from its context. Browser coverage includes camera denial, dim lighting, interrupted holds, session expiry, the bundled model rejecting a non-face, and a generated EAN-13 video decoded by the actual stock scanner. Physical device accuracy remains a manual check.

Validation used a clean PostgreSQL run (143 tests), followed by 12 focused checks covering final changes and the additional protected job test. Edge passed 35 general and 5 grocery tests after database startup. The initial application bundle fell from 652 kB to about 441 kB minified. The face library is still a large on-demand download. Vercel caches its static model assets for one day. No portraits are included in that cache rule.

## 16 December 2026 — Mobile workspaces and presentation review

The owner approved all five parts of the interface critique. Preserve the cream and forest-green identity, desktop sidebar, grocery photos, split sign-in, language switch and guided ten-second capture. Give each role a shorter path to daily actions.

- A fresh retailer login reproduced a 1,151 px sidebar and 215 px catalogue at 1,366 px. The global Quick stock button occupied a grid cell until the inventory chunk loaded its positioning rules. Keep scanner CSS in the initial workspace and cover a fresh session in Playwright.
- At up to 850 px, use a fixed bottom bar. Retailers have Home, Orders, Scan, Stock and More. The cart stays in the header and in More. Suppliers have Orders, Products, Deliveries, Analytics and More. Admin gets Overview, Users, Activity and More. Preserve staff restrictions. More contains the account and remaining permitted destinations. Driver route controls stay directly accessible.
- Keep search and compact category and brand rows above the offer. Rank repeat items by order frequency in the latest 20 supplier orders, excluding closed orders, and check current catalogue availability. Up to four shortcuts add the current minimum quantity and open the cart for review. Product cards have pack steppers. Order history has milestone, details, tracking and repeat actions. Do not depict a cancellation as delivery.
- Stock entry can collapse. Estimates use the same sales observation window as reorder alerts, including store-managed items. When no sales are recorded, omit the estimate. Reorder scrolls to the specific suggestion and payment terms for confirmation. Do not submit orders on shortcut clicks.
- Business verification shows trading access separately from pending checks. Staff management, business changes, submitted documents and existing verification receipts are individually accessible. Use labelled fields. Invoices show overall outstanding, upcoming and overdue balances with Dhaka dates, plus order and receipt actions.
- Supplier shortcuts filter the current order list. Ready to dispatch uses the delivery API eligibility rules, including payment and prior assignment. The product menu groups duplication and availability changes. Activation changes still require saving the edit form.
- Delivery completion for routing means proof was recorded at every stop. Inspection, confirmation and settlement remain separate. Driver summaries count stops on routes scheduled for today in Dhaka. Cash amounts come from the existing order payment summary and disappear after driver entry or proof. Existing order details remain available. Route time is an illustrative planning estimate based on 15 km/h between shops plus ten minutes per stop. It excludes travel to the first shop and traffic.
- Mobile supplier analytics lead with the date range and map, with collapsible advanced filters and a neighbourhood sheet on selection. Trends use existing privacy-protected previous-period aggregates. Admin highlights outstanding reviews, offers activity filters and adds business names to matching references. Existing count cards already open filtered accounts.
- Improve Bangla pack and offer wording, secondary text size, keyboard focus, touch spacing, reduced-motion support and empty states. These changes require no database migration or seed replacement. No changes to real payments, identity providers or private credentials.

Validation on isolated PostgreSQL passed all 144 backend tests. Browser coverage passed 36 general and password flows plus 6 grocery flows, then two focused checks for pack pricing and inventory-only staff (one overlapping, 43 distinct passing tests). The mobile staff test overrides the permissions feed without changing the live account. Tested 320, 360, 390, 768, 1024 and 1366 px widths in Edge. The production build and lint pass. The optional local face comparison library remains the source of the large chunk advisory. Release from a clean archive of main to the existing lenden project. Smoke checks on the live database are limited to sign-in and reading pages.


## 16 December 2026 · Verification and daily shop work

New registrations require an administrator’s licence check. OCR helps with data entry only. A rejected or absent file cannot activate trading. The applicant can submit for help and respond to corrections. Existing approved accounts keep access. New licence numbers on renewals require fresh evidence and issuer details.

Page visits clear relevant notifications without resolving tasks. The retailer decides on proposed replacements before delivery. Suppliers see held online payments before invoices exist. Keep the invoice list out of the bilingual credit ledger. The driver sees one load and counters for the selected route. Use one transaction for a new store item, optional brand, opening quantity and barcode. A deliberate sale confirmation prevents accidental deductions from repeated scans. Return instructions identify the supplier document or transaction number.

The additive store_brand_0020 change on lenden-vercel / lenden_web preserved 1,406 inventory rows. The isolated PostgreSQL suite passed 145 tests. Eleven Edge grocery workflows passed, including licence autofill, rejection of unrelated text for autofill, section read state, replacement approval, supplier advance visibility and driver proof. The scanner test uses a generated EAN-13 video stream. Physical phone focus and packaging still need field testing.


## 16 December 2026 · Shop restocking, advances and delivery handoff

- Selecting an order in Credit ledger opens the order sheet immediately. After checkout or supplier review, use the highlighted next step. In the supplier view, Assign to delivery driver opens the route editor with the selected order, area and date. An existing assignment opens its route. The order sheet and retailer tracking refresh about every eight seconds while visible.
- Store products have no supplier pack minimum. Estimate seven days of sales using the shop's own sale movements over up to 30 observed days. Subtract stock on hand, round up to a piece or a thousandth of a measured unit and suggest only a positive shortfall. The shop enters what actually arrived. This never creates a supplier order.
- An online advance or a full online prepayment creates an ADV document when confirmed. For advance plus credit or advance plus cash, the shop can instead declare cash paid directly to the supplier. The supplier must confirm or decline. Pending cash blocks another payment and dispatch. Cash never enters online custody. Supplier confirmation records the advance once. A normal cash-on-delivery balance still follows driver collection and shop confirmation.
- Each new advance snapshots the parties, lines, amount paid, remaining balance and order total. Existing advance documents are reconstructed from payment and order data. Both parties can download English and Bangla PDFs. Only the final invoice starts the credit deadline. ADV documents do not add a second ledger debt.
- Payment provider choices use a local sample code LD42. No financial credentials are sent or stored. The four PNG brand marks are from [SSLCOMMERZ](https://securepay.sslcommerz.com/gwprocess/v4/image/gw1/bkash.png). The [Rocket logo](https://commons.wikimedia.org/wiki/File:Rocket_mobile_banking_logo.svg) is by Nahian.
- At arrival, the shop checks goods and generates a six-digit delivery code. A keyed digest binds it to the order and assigned driver. It expires after five minutes. Regeneration invalidates the old code after a 30-second cooldown. Five failed attempts lock it until expiry. Saving proof consumes it. The driver finishes the stop. The shop confirms quantities separately before stock and final billing. A discrepancy goes to review.
- One open or escalated retailer complaint per order prevents duplicate reports. A supplier inspection report does not suppress a retailer complaint. Record missing, damaged or wrong goods, units, details and requested remedy. Complaints request action without changing debt. Inspection determines payable units for shortages. Use Returns for goods received. A supplier can apply a completed refund or credit note to the invoice once. Replacement has no invoice deduction.
- Apply migration handoff_0021 before deploying the API. It adds three nullable JSON columns on orders to the existing lenden_web database on lenden-vercel. Do not reset seeded accounts or transactions.


## 2026-12-16 — Reordering, driver handoff, disputes and refunds

* Choose terms on each supplier restock suggestion and at checkout. Nothing selects COD implicitly in those screens. An outside purchase still records stock locally.
* Complete the final stop to release a driver's date. Preserve route history, the driver who delivered and access for cash reconciliation. Older finished routes release on reuse. Other stops and other bookings remain reserved. Active drivers may share a location with their own supplier while their route screen is open. Refresh every 30 seconds, hide coordinates older than three minutes and clear them on completion. Never assume the address of a destination is a driver's GPS position.
* For new missing-unit complaints, ask the assigned driver to state a count separately. A supplier may escalate with evidence only if the count and delivery proof both match the dispatched quantity. An administrator must independently review, give reasons and either dismiss or confirm a false claim. Reject confirmation when inspections, returns, corrections or open complaints conflict. A confirmed false claim costs 50 points once per order. Allow reversal and retain decisions. A normal shortage, report, OTP, or driver statement alone has no penalty.
* Move proprietor licence scanning to Business verification after signup. Staff linking retains its business identifier. Scanning prefills editable fields and cannot grant approval.
* Separate amounts due, prepayments and invoice history. At return handover use the refund method selected by the retailer after supplier approval. Apply the adjustment to outstanding debt first. Only the remainder reduces paid funds. Keep original receipts and show net paid separately. No real provider payout is initiated.
* Migration operations_0022 follows handoff_0021. Adds nullable completed driver and position to delivery_plans, quantity_review to orders, and refund amount (zero for existing rows) and method to invoice_adjustments. No reset.

### Tahmid's Module 3 review

The attached document concerns Feature 12. Keep counterparty access limits, price snapshots, pack-based counts, evidence review, auditable reversals, single-use credits, Dhaka date cutoffs and 14 days as the default. Supplier terms may vary. The current handoff uses a retailer code and confirmation for ordinary deliveries. Independent inspection remains a dispute path. Advance records do not create a second debt. The prototype projects confirmed cash and test payments separately from the verified ledger.

The document's lifetime reputation calculation is distinct from the profile's credit rating. The profile uses a 180-day invoice window. Late days 1–3, 4–7, 8–14 and 15+ cost 5, 10, 15 and 25 points respectively. Five consecutive on-time settlements restore up to 10, capped at 100. Credit pauses below 40 or over 14 days overdue. Serious verified disputes are counted separately by order, including independently witnessed refusals. Use a fixed 50-point deduction, not a percentage of the current score.


## 2026-12-17 — Business ledger, handover and recovery

This entry supersedes the 16 December directions for manual driver questions and credit-ledger navigation. The implementation covers the 22-phase work plan.

### Cash collection and receipt

A retailer's recorded amount, a driver's recorded collection and cash reaching the supplier are three different events. The database review before migration found three retailer entries without a corresponding driver entry. Preserve these as pending. Do not manufacture a collection or close an unpaid balance. The supplier can see either party's report from Invoices & payments and Business ledger. The driver's cross-route queue keeps completed deliveries visible until settlement.

When driver and shop amounts agree, deduct the collection from customer debt. Keep the cash in transit until the supplier confirms handover. Partial payment requires both parties to identify the partial collection. Offer the remaining balance online after confirmed delivery. Route conflicting amounts to admin review with the previous statements retained. Supplier acknowledgement requires the matched amount and issued invoice. COD never enters online custody.

An ordinary receipt after driver proof uses the existing atomic inspection, inventory and invoice routine. Show products and counts before Confirm delivery & add stock. Report discrepancies for review before full receipt. Independent inspection handles partial counts, existing conflicts and restricted credit. Existing receipts prevent duplicate increases. After completion, View invoice moves to that order's document.

### Prices, business accounts and credit

Keep pack price, promotion, discount and net price on each original or replacement order line. Fixed-price campaigns and percentage campaigns respect pack minimums, dates and areas. Use the lowest eligible price. Reconstruct missing advance display fields only from a unique matching snapshot. Preserve the original advance record in history. A final invoice carries the remaining debt. Never bill an advance twice. Omit zero-value adjustments from the concise invoice.

Business ledger reports performance, inventory estimates, supplier or shop balances, recorded funds, discounts, returns and exceptions. Date filters mean Dhaka calendar days. Snapshot cards show current balances even with a filtered transaction history. CSV covers the filtered list and running net movement. This is a business statement, not a bank statement. An invoiced sale and a payment represent different things. Pending supplier receipts appear separately. Local stock sales assume payment at the till. Outside purchases with a recorded price assume immediate payment. Opening quantities have no cash flow. Profit uses known unit prices and latest known cost. Historical movements without prices stay unpriced.

For a structured shortage use the original allocation, fulfilled product, order price, proof, driver, route, timeline and optional retailer/supplier photos. New OTP-confirmed handoffs retain only a verification marker. Existing records without that marker remain unlabelled. Supplier can escalate directly after proof with a reason. The previous driver statement API remains compatible with existing requests. Disputed value is excluded from overdue calculations while the complaint is open or escalated. No automatic write-off. An admin can uphold, dismiss, record driver fault, confirm a false claim or reverse a verified penalty. A confirmed false claim costs 50 points once per order. The administrator must check independent evidence. The OTP alone proves handover, never quantity. Driver incidents do not lower shop credit. Refunds and adjustments still require the corresponding return or correction action.

### Recovery and operations

Account and driver recovery keys are single-use. A new key supersedes the last. Only a keyed digest is stored. Codes expire in ten minutes with five attempts and a 60-second resend delay. Reset increments session_version. Configured HTTPS relays receive a bearer-authenticated POST containing to, code and expires_in. RECOVERY_EMAIL_URL, RECOVERY_SMS_URL and RECOVERY_TOKEN must be provided privately by the operator. Without a relay, recovery requires a previously saved key. The UI cannot send SMS or email by itself.

The additive migrations accounts_0023 and pricing_0024 preserve existing records. All cash and provider actions retain the existing prototype boundaries. No live payout integration was introduced. Event refresh and visible-tab polling keep financial and delivery views current. Draft protection covers major forms and the order sheet. English/Bangla labels, focus visibility, reduced motion and compact screens are part of the regression pass.

## 2026-12-17 — Complaints, refunds and workspace clarity

Retailers need to understand a case quickly while serving a customer. Keep one searchable list with the product or report first, the order and case numbers underneath, and the current status and next action together. Open one case in place. Keep the full original report, including older free-text descriptions, in the detail view. Only show applicable filters and avoid a second ID form. A linked complaint can still open from an order or notification.

For returns, distinguish the request, the supplier decision, physical handover and financial outcome. A refund first offsets any outstanding balance. Display the recorded payment method, reference and amount when available. Let an adjusted return open the relevant invoice through the order sheet. A submitted request does not establish that money was refunded.

Keep the existing brand, sidebar and phone dock. Phone and desktop have equal priority. Use plain English and Bangla, visible focus, labeled fields and text alongside status colours. Separate opening quantity from cost, movement quantity from price, and new pack size from existing barcode assignment. A driver without routes sees the empty state. Provide a separate cash review shortcut and a clearly named final confirmation.

This is a presentation and navigation change. No migration, account reset, real payment integration, ledger recalculation or change to dispute permissions is required. Test fixtures use isolated local databases. Do not reseed the hosted database for this release.


## Payment reconciliation · 2026-12-17

Account-facing invoices and ledger balances use the same calculation. Official verified payments stay separate from reconciled prototype receipts. Matched COD clears the shop's debt while driver handover controls the supplier's cash flow. Supplier-confirmed cash advances count immediately. Online funds stay held until confirmed receipt. Before delivery, remaining amounts on prepaid orders are shown separately from credit.

## Complaint evidence · 2026-12-17

Retailers own missing-item reports and complaint photos. Suppliers can review the report and photo, reply and escalate. Previously attached supplier photos retain their original attribution.

## Face matching and payment settlement · 2026-12-18

The uploaded image and camera frames stay in the browser. A local portrait match uses both FaceRes similarity and normalized descriptor agreement over at least ten seconds. Low confidence requires a retry. The green check reports portrait agreement only. It cannot prove government identity, and browser summaries are untrusted outside the prototype. Production continues to require a trusted identity provider.

Cash collection belongs only to COD and advance plus COD. A cash advance acknowledged by the supplier before dispatch remains a separate action. For advance plus credit the remainder is payable online in instalments. Only matched driver and retailer amounts settle COD. Driver handover changes supplier cash custody separately. Retry eligible unreconciled prototype receipts during maintenance, repeated delivery confirmation and cash review resolution. Keep incomplete, disputed and excessive payments for review.

## Missing goods and held advances · 2026-12-18

An OTP records the handoff. The retailer and supplier can still disagree about the delivered quantity. For a missing-item complaint the supplier can approve the retailer’s count, or an administrator can uphold it after escalation. The retailer then confirms the agreed count and the other items. Older reports need an explicit count. A closed report with no decision can be reopened by an administrator with a reason. A verified false claim is excluded.

Apply the stock change, invoice or quantity correction, eligible advance release and complaint closure together. Preserve driver proof and previous payment statements. The retailer and driver must each confirm cash actually exchanged. Supplier handover tracks custody separately. If an agreed shortage causes an overpayment, record the excess once as a prototype refund. Leave conflicting evidence and unsupported refunds for review. No historical payment or quantity was confirmed by deployment.

## Reconciliation and daily tasks · 2026-12-18

A complaint can cover multiple missing products. Keep the original delivery proof and one active complaint per order. The shop reports missing units for each affected product. The supplier or reviewing administrator approves the complete set. The retailer confirms all counts together. Each invoice line and receipt is reconciled under the same order lock. A conflict rolls back the transaction. Existing single-line records remain readable.

A refund changes the account balance once when processed. The retailer acknowledges receiving it separately. Acknowledgement records evidence without posting a second payment. Preserve cash statements, held advances and the separate supplier handover. Report repeat complaints to administrators for review without assigning automatic penalties.

The home screen groups tasks by role. Show the responsible party on order details, keep pending refunds visible, and refresh financial views after relevant activity. Use the existing notification stream with polling as a fallback. Keep photographs out of routine quantity polling.

Neon’s configured history retention was six hours during this release. A local isolated PostgreSQL dump and restore checked the schema version, business count, product count and total stock. Production data was not exported. The historical integration database is on an older revision and is separate from the deployed application.


## Supabase Storage rollout

Use Singapore project fbzelesjtpmahaaeiwvb for images and files. Keep Neon and existing FastAPI permissions. Enable each storage path only after copy and access tests pass. Keep original files. See frontend/supabase/README.md for rollout and rollback.
Rollout on 2026-12-19 verified 83 public assets and 16 private records byte for byte. Anonymous reads succeeded for the public probe and were denied for the private probe. Original records remain in Neon.


## Supabase public image cleanup

79 verified public images now load directly from Supabase with a local SVG placeholder. Payment logos, local SVG branding, fonts, model files and credits remain bundled. This supersedes the VITE_SUPABASE_ASSETS toggle and local duplicate fallback. See backend/scripts/public-assets.json for SHA-256 checksums.

## Administrator access and active delivery contact

Administrators sign in at /admin/login with a tab-scoped session. The public business login rejects administrator credentials. Both endpoints verify roles on the server. No public navigation links to the admin form.

Order details offer phone and SMS links to the assigned driver during on_route and arrived only. Access requires the order's supplier or retailer and delivery permission for staff. Calls and messages use the device's apps. Existing driver location sharing remains opt-in and supplier-only.

## Driver contact in Order Details

Supersedes the active-only contact rule. The assigned driver's phone number and Call remain visible to the order's retailer and supplier after delivery and settlement, using the completed route assignment. SMS ends at delivery for non-cash orders and stays available through pending cash handover for COD. Cancelled and rejected orders, suspended drivers and unauthorized viewers are excluded.

## 2026-12-19 — Delivery communication
Use one temporary conversation per assigned order for its retailer, supplier and driver. Driver progress changes post automatically. Keep Message beside Call and in Messages. Remove the conversation after receipt confirmation and any required COD handover. Outstanding credit does not extend chat. Keep Call available for follow-up.
FastAPI checks membership on each read and write. Supabase Realtime sends empty refresh hints on opaque topics. The client resyncs on reconnect and periodically. Keep message bodies in Neon only while the room is open. Closing deletes messages and read positions from active tables. Normal database backup retention still applies.

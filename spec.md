# LenDen product specification

LenDen is a B2B ordering and inventory platform for small retailers in Bangladesh. A retailer can buy from multiple brands in one checkout. Each supplier manages its own products, offers, fulfilment and assigned drivers. The intended delivery experience guides drivers to the shop without routine phone coordination.

## Current phase

Features 1–14 are integrated. Feature 11 is simulation-only. The main application supports Bangla and English. Some Module 3 screens still use English. Features 15–16 remain later scope.

## Feature 1 · Registration and business verification

- At first registration, the applicant completes a live camera check so their face and liveness are verified against a trusted NID portrait through a provider-agnostic e-KYC adapter (hosted/Web SDK session + signed callback, so selfie recordings and NID portraits never touch LenDen storage). The workflow also verifies the phone number and collects business documents.
- Store only a keyed HMAC hash or pseudonymous provider subject token returned after e-KYC success (never raw NID numbers, NID images, or portraits). Allow the same verified NID across distinct businesses or staff roles, but route repeat or previously-rejected NID matches to administrator `needs_review`.
- A proprietor can apply directly. A representative must show authority to act for the business (`authorization` document type instead of re-uploading the proprietor's already-verified trade licence or TIN certificate).
- Representatives link via trade licence / verified-proprietor lookup or an invite code rather than a raw internal business ID. Obtain the proprietor's confirmation in-app and optionally via SMS/OTP to the proprietor's independently verified phone. The manager also completes their own live NID check.
- Read trade-licence fields with OCR (`read_licence`) and check the issuer record where an optional `LicenceIssuerAdapter` is configured. In production, route unreadable or mismatched OCR (`licence_read != "submitted_number_found"`) to `needs_review` and parse extra fields (business name, owner name, expiry date) as structured review signals, while keeping demo auto-approval predictable with fictional files.
- Every new proprietor requires administrator approval, even after a successful scan and issuer lookup. With phone and identity complete, a missing trade licence can be referred for help. Approval requires a licence file, number, remaining evidence, issuer contact method and confirmation.
- Pending and rejected applicants can edit mistyped registration fields (`business_name`, `owner_name`, `address`, `area`, `trade_license_no`, `tin`, unverified `phone`) and respond to multi-item admin correction requests. Supersede replaced document files and repeat only checks affected by the edit or document replacement while preserving passed live e-KYC.
- Verified proprietors (never staff) may update routine shop details directly; regulated identity updates (phone via new OTP, or renewed trade licence / TIN via document + issuer/admin review) stage without suspending active shop operations until approved.
- Send new claims against an already-linked licence to admin review. Preserve the existing shop's access. Link a verified, proprietor-confirmed manager to that shop. Keep disputed claims pending.
- Authorized shop managers use individual logins to record sales and damage, place orders, confirm deliveries, and raise complaints or returns. The proprietor controls registered business identity and staff access.
- A proprietor can revoke a manager's access to that shop immediately, including during active sessions. Past orders and stock movements retain the manager's name.
- Authorized supplier representatives use individual logins to update available stock, confirm quantities and delivery dates, propose substitutions for retailer approval, reply to complaints, and assign drivers for their supplier's orders. Changing prices, creating or publishing/deactivating products, publishing promotions, and approving financial return remedies (`refund` or `credit_note`) require a separate permission (`pricing_allowed`) granted by the supplier's proprietor.
- Unapproved shops can sign in for verification and corrections only. Catalogue browsing, product drafts and operations require approval.
- An identity-service or SMS-gateway outage (`503`) leaves the application pending so the applicant can resume with saved business details without burning OTP cooldowns/quotas. A face mismatch also leaves the application pending for fresh live capture; after a configurable mismatch threshold (e.g., 3 attempts), allow the applicant to request admin assistance (surfacing the application and receipts in the admin queue) while keeping approval blocked until a fresh live e-KYC check succeeds.
- Passing a production identity check requires a signed callback containing the applicant’s current, unexpired `session_id`, the subject token, and explicit JSON booleans `checks.liveness: true` and `checks.trusted_nid_portrait_match: true`. Starting a new hosted session supersedes the previous one. A completed attempt is consumed. Repeated delivery of the same result is idempotent.
- Demo comparison runs locally with @vladmandic/human. Choose a JPEG, PNG or unlocked PDF up to 10 MB. For PDFs, select the portrait page and drag a crop around one face or use the whole page. PDF.js renders the page locally. The PDF and rendered image stay in the browser. Open the camera in even light. Look ahead for two seconds (0–20%), lift the chin slightly, then hold for eight seconds of valid capture (20–100%). Each phase requires at least three matching frames. The minimum is ten seconds of usable video, excluding loading, the transition, missing frames, poor light and interruptions. The illustrated guide above the mirrored camera uses English or Bangla. A percentage inside the ring shows capture progress only. It never decreases within an attempt. Progress pauses during interruptions and the final second must be steady, and closing the camera clears progress. Transient framing or similarity changes are filtered for 400 ms before switching the instruction. A sustained session error requires signing in again. There is no blink, side turn or return to centre. The scan timeout remains 45 seconds. Each accepted frame requires similarity ≥0.50. Four clear readings below 0.45 before a baseline can record a mismatch. Inconclusive scans prompt review and retry locally without a failed receipt. Only the outcome goes to the demo API. These gestures cannot authenticate an NID or prove liveness. Validate on representative devices and consented examples before changing thresholds.
- For each attempt, LenDen stores only an `IdentityReceipt` with outcome, timestamp, provider reference when available, and reason where applicable. Selfie recordings and NID portraits are excluded from LenDen storage.
- Automatically delete each verification attempt receipt after a configurable `IDENTITY_RECEIPT_TTL_SECONDS` retention period (defaulting to 90 days / `7776000`s in production and 24 hours / `86400`s in demo). Expiry preserves the applicant's account and current verification status.
- Store uploaded verification documents via a `DocumentStorage` adapter (local `UPLOAD_DIR` in dev/demo, S3-compatible / Neon Object Storage in production) gated behind admin authentication.
- Configure production SMS OTP via a Bangladesh HTTP SMS gateway adapter (e.g., SSLWireless / Alpha SMS via environment configuration, with Twilio as an optional driver). Live vendor credentials and sandbox testing remain deployment-time configuration.
- Existing accounts were created for the demo. Implement verification from the first registration of each production applicant. Legacy production account migration is outside this release.
- Registration with LENDEN_ENV=demo uses fictional documents, a test verification flow and a visible verification code. Explain that verification is simulated without exposing account choices.

### Feature 7. Driver registration and route suggestions

- **Ready to assign** groups eligible orders by area and date, starting with the earliest date and order ID. Each batch contains up to 100 orders within 5 km of its first shop. Suggest the smallest available vehicle that fits the batch. One vehicle and driver can be reserved once per Dhaka calendar day. Skip missing entrances, past dates, expired licences, unavailable drivers and prior bookings. Orders stay whole.
- **Use suggestion** opens the same editable form as **Choose orders manually**. Review priority, capacity, area, date and driver. **Assign & notify driver** saves the route and opens **Assigned routes**. Coordinators can change drivers, reorder stops, or optimize again. A single stop needs no reordering.
- Route maps start at a confirmed shop entrance. The planner tries each eligible first shop, visits priority stops first and compares travel costs with the existing order. It uses OSRM travel times when configured and straight-line distances otherwise. Distances exclude travel to the first shop. These are estimates, without live traffic, time windows or physical volume data.
- **Drivers & vehicles** lets verified suppliers and active staff invite a phone number. Production sends a private 24-hour invitation by SMS. Demo shows the invitation to the supplier. Under **Driver login → Register as a driver**, submit the invitation, a password of at least 12 characters, licence and vehicle information. Admins privately review uploaded PDF, PNG or JPEG evidence up to 5 MB. Existing drivers without passwords can be reinvited to set a first password without replacing their application. Approved phones, plates and licences are unique.
- Sign in with the invited phone and password. Five incorrect attempts lock the account for 15 minutes. Driver sessions last 24 hours. Each request checks current approval, licence validity, supplier and assignment. The old plan ID and OTP login and supplier-issued access tokens have been retired. Business phone verification is unchanged.
- Assignment and reassignment create an unread route notice in the same database transaction. Production attempts SMS after commit. An SMS failure leaves the route available and shows a warning to the supplier. The visible driver screen checks every five seconds and when reopened. Drivers see their own routes, numbered shops, quantities, directions and proof actions. Reassignment removes the former driver's access immediately on the server.
- Demo driver phones are `01700000001` (Rafiq Hasan), `01700000002` (Sadia Akter) and `01700000003` (Imran Ali). Use the configured demo password. Never use real licences in demo.

### Registration walkthrough

1. Choose retailer or supplier and proprietor or representative. Enter business and applicant details, address, area, phone, licence, email and a password of at least 12 characters. Suppliers must enter a 12-digit TIN. Retailer proprietors can choose **Set on map** to confirm a shop entrance. Use GPS, search for a public landmark in Bangladesh, tap or drag the pin, or paste latitude and longitude from Google Maps. A confirmed pin is optional at registration and can be edited in Deliveries. Staff registration cannot set it.
2. Representatives choose exactly one link method. Use a seven-day, single-use invite or the proprietor’s verified phone. Both require matching role and licence. Successful registration consumes the invite. Public registration rejects raw business IDs. Linking alone grants no staff access.
3. Sign in and open Business verification. Verify the applicant’s own phone and complete identity verification. In demo use the displayed code and sample portrait. In production use the hosted provider. Resume after interruptions, request assistance after repeated mismatches and complete a fresh check before approval.
4. Proprietors submit a trade licence and supplier TIN evidence where required. Representatives submit authorization, obtain proprietor confirmation and await administrator approval. Supplier pricing permission requires a separate proprietor grant. Reviewers may request specific corrections.
5. Use a new application to demonstrate onboarding. Existing verified demo accounts skip identity capture and initial document submission. Use fictional data only. For a seeded staff walkthrough, generate an invite under Staff & Proprietor Controls on Retailer A, use licence `TL-DEMO-RETAILER-A` with a separate applicant login and phone, and confirm access in the proprietor workspace. To demonstrate phone linking, register a proprietor and verify their phone first.
6. Approved proprietors can stage a new licence or TIN and upload the corresponding evidence through `/verification/business-identity/documents`. Confirm a changed phone by OTP. These actions keep the existing business active during review.

## Features 2–10 · Product scope

| Feature | Intended outcome |
| --- | --- |
| 2. Inventory and reorder alerts | Track catalogue goods and products purchased outside LenDen. Each retailer can assign, list and delete piece/carton barcodes with different unit counts. Scan or enter a barcode (returning item name, stock balance and pack units), confirm the quantity and record a sale, damage or purchase. Calculate reorder suggestions for orderable supplier products. |
| 3. Unified catalogue | Browse verified brands and suppliers with prices, pack sizes, availability, minimums and offers, using dynamic category, brand, supplier and service-area filters (`/catalogue/filters`). |
| 4. Retailer orders | Open Catalogue, My Cart and My Orders from persistent retailer navigation. My Cart shows the pack count and supplier totals. Submit a mixed cart once. Checkout opens My Orders with status filters, expandable tracking and Buy again. Split it by supplier automatically. Expose `allows_pending_edits` and `allows_pending_cancellations` on orders, and support reorder suggestions, tracking and permitted changes. |
| 5. Supplier products and offers | Manage listings, stock-only updates (`PATCH /supplier/products/{id}/stock`), price, service area, order edit/cancellation policies (`GET`/`PUT /supplier/order-policy`) and full promotion lifecycle (create, update, delete) with quantity and expiry conditions. |
| 6. Fulfilment | Confirm full or partial quantities and expected delivery dates. Obtain retailer approval for substitutions. |
| 7. Route planning | The retailer saves/reads the shop entrance (`/retailer/shop-entrance`). Enter a Shop ID (e.g. `LD-R-0002` or `2`) to display the saved address and entrance for this supplier’s eligible orders. The retailer sees the ID in the sidebar and Deliveries. Apply a suggested group or select orders manually. The route form requires confirmed shop entrance pins. Google Maps opens from the coordinates or the driver navigation link. Assign drivers and sequence stops by date, priority, vehicle capacity and travel time. Allow coordinator adjustments. |
| 8. Delivery proof | Show delivery progress to both parties with driver-attributed history (`Driver: <reference>`). Capture actual quantities, recipient and time, and let the retailer confirm receipt or report discrepancies. |
| 9. Disputes | Track retailer complaints, supplier responses and admin escalation through resolution using shared database session transactions, keeping resolved complaints frozen. |
| 10. Returns | Evaluate eligible quantities and reasons, record the decision (gating `refund` and `credit_note` approvals under supplier `pricing_allowed`), validate settlement references (minimum 3 characters), and update inventory and orders for replacements, refunds or credit notes. |

### Retail selling units

- A retailer creating a store product and a supplier creating a SKU choose **Piece**, **Kilogram** or **Litre**. Existing items default to pieces, except the known demo 5 × 1 kg rice SKU. The selling unit is fixed after creation so earlier stock and barcode history retain their meaning. Use a separate SKU for a different unit.
- Use pieces for sealed packets or bottles, even when the label carries a weight or volume. A Potata packet counts as one piece and a carton barcode can represent 12 pieces. A sealed 500 ml oil bottle counts as one piece. Loose oil can be entered in litres or millilitres.
- Store kg and litres to three decimals. Switching between kg and g or L and ml converts the quantity. Sales, external purchases, damage and barcode sizes accept positive quantities to the gram or millilitre. Fractions of a piece and sales exceeding available stock are blocked.
- Supplier orders remain whole packs. The supplier sets the whole number of base units per pack. Receipt, delivery proof and returns still use whole base units. Receiving three 5 kg packs adds 15 kg. Selling 250 g leaves 14.75 kg. Reorder calculations use measured stock and sales, rounding the order to whole packs.
- In **Stock & receipts**, search by name or SKU, expand category/brand filters or restock suggestions, or record a sale directly in a product row. **Stock entry → New product / barcode** manages local goods and pack sizes. Retailer A starts with 25 kg of separately purchased loose rice. Reseeding preserves that balance. The four-product reset excludes this local item.

## Interface and demo catalogue

- Resolve registration mode before showing sign-in. If the mode lookup fails, keep sign-in available and disable registration. Keep credentials empty in all modes.
- Leave phone, area and address blank until entered. Associate registration and driver inputs with labels. Announce feedback, focus the first server-identified invalid field and return focus to the original trigger when leaving a secondary form.
- Keep the split desktop layout, two-color headline and three local product photos. At 390 × 844 the full Sign in action fits in both languages. Use touch targets of at least 44px for the language switch, secondary links and sign-in controls.

- Keep the same cream and forest-green sidebar across roles. Show Incoming Orders first for trading suppliers, with the pending total from the API and Review order on pending rows. Keep policy settings and product creation collapsed until opened.
- Fill route date and area from the chosen order or group. Show selected packs against capacity and block empty selections, mismatched dates or areas and excess packs. Suppliers review one pending return at a time. Clear decision inputs when switching cases.
- Show “Trading enabled” for trading accounts in demo mode. Present identity, phone and missing documents separately. Preloaded demo access does not establish real verification.
- Keep two admin panes and display Needs review. List required documents as submitted or missing before the decision controls. Retailers need a trade licence, suppliers also need a TIN certificate, and representatives need authorization. Preserve evidence downloads and issuer confirmation for production renewals.

- Keep cream, forest green, the sidebar and grocery photography. Place search, filters and aisles before the compact offer banner. Align per-pack prices, minimum orders and available packs above the cart buttons. Show the offer threshold separately from the minimum order.
- Right-align On Hand with tabular numerals. Flag low stock with a single amber Restock needed chip. Keep the amber suggestions strip, green Sell and outlined Damage controls.
- Use matching outlined secondary buttons and rounded rectangular fields for deliveries and returns. Drive both the tracking badge and timeline from the delivery stage. Show an amber clock for Delivered, awaiting inspection. An order status of delivered alone does not indicate inspection is complete.

- Bangla opens by default. A persistent English switch covers the existing retailer, supplier, driver, verification and administrator workspaces. Headings and the `LenDen.` mark use self-hosted `Bricolage Grotesque` paired with `DM Sans` (`Hind Siliguri` for Bangla). Business names, references and submitted evidence retain their source text.
- The retailer catalogue opens with a full-width clickable Offer Poster Carousel (crossed-out/offer prices and ending countdowns), followed by a horizontal category & brand aisle filter (`AisleFilterStrip`, shared with Inventory via `/inventory/items` category/brand fields). Product cards show transparent cutouts, pack size, wholesale price in taka, stock, minimums, and active offer countdowns. The basket groups lines by supplier with thumbnails and quantity steppers, survives tab navigation, and submits one checkout. Buy again uses current catalogue prices, and Inventory surfaces interactive Restock Suggestions at the top alongside simplified barcode/movement controls and a milestone delivery tracker.
- The sample demo listings include PRAN Potata biscuits, Rin Advanced washing powder (`0.5 kg` and `1 kg`), Uthan tea/lentils, Shonar oil/biscuits, and River Pop beverages alongside starter inventory and three active offers for `retailer-a@demo.lenden.invalid`. Local assets and photo credits ship with the frontend.
- Migration `catalogue_ui_0009` adds optional `name_bn` and `image_path` to products. Catalogue and supplier reads expose both fields. Older products fall back to their existing name and a package icon. Demo seeding keeps order and inventory progress on subsequent runs.

### Catalogue filters and delivery receipts

- The category selection outline stays inside its tile. Both **All products** controls clear category, brand, search, supplier, area, availability and pagination in the catalogue. Inventory clears its own search and filters. Each workspace lists brands associated with its actual products. The two Rin pack sizes share one Unilever filter and use separate photos.
- **Stock & receipts → Receive deliveries** lists outstanding items from `GET /inventory/deliveries`. Each entry identifies its order, supplier, product and unit, including separately allocated replacement products. The limit is the lower of allocated and driver-reported units. Without a driver record the allocation is labelled explicitly. Enter a whole count, check any shortage, then confirm the final quantity. Zero-count deliveries cannot be added. Use Complaints & returns for shortages.
- Saved lines move to receipt history with an order filter. Submitting a receipt uses the existing idempotent order-line endpoint. Review older receipts without re-entering internal IDs.

## Repeatable demo

Run the isolated stack. Sign in manually with the test credentials listed in README.md. No public account shortcuts, account suggestions, environment badges or reset controls appear. Only payment and verification tasks explain their simulated nature.

An admin can confirm **Restore demo stock and offers** (POST /admin/demo/reset) to restore the four starter inventory balances and renew three sample offers. Adjustments appear as demo_reset movements. This preserves orders, sales history, applications and other user records, so alert totals can change. Use a fresh isolated volume for a completely clean walkthrough. Migration 0011 blocks downgrade while reset movements exist.

## Account photos and daily workspaces

- Retailers, suppliers and drivers may choose a profile photo during registration. Select the photo or initials above the name to replace or remove it. Small screens use a compact avatar at the start of the navigation row. Registration and verification work without a photo.
- The current account can read or change its thumbnail via GET/PUT `/account/profile` or `/driver/profile`. Send a base64 image in `photo` or null to remove. Accept still JPEG, PNG or WebP up to 5 MB and 20 megapixels. Store a 256 × 256 JPEG without original metadata. Identity and licence checks remain separate.
- Verified suppliers land on **Incoming Orders**. Search by shop, order or product, filter by stage, review requested value and sort by delivery date. Filling quantities from available stock requires review before submission.
- **My Products** includes category and stock filters, live offers, inline pack counts and duplication into an unsaved inactive draft. Set a unique SKU and stock before publishing. Pending suppliers can prepare drafts.
- Retailers and suppliers have separate **Complaints** and **Returns** pages. Admins retain complaints review only. Filter cases by status or **Needs action** and sort by replies or quantity. Returns also support remedy filters. Retailers choose from their own receipts via `GET /retailer/returnable-receipts`. Non-rejected claims reduce the remaining quantity. Submission rechecks the limit.
- Each page exports the current filtered and sorted rows as UTF-8 CSV, with headers in English. Empty results disable export. Bangla digits work in searches. Verified supplier and retailer pages support browser Back and reload.


## Handoff and verification status

Backend migrations extend through `payment_terms_0016` (building on baseline commit `2586b91`). Run the [isolated demo](README.md#run-the-isolated-demo) for demo review, or pair `LENDEN_ENV=production` with [sandbox_providers.py](backend/scripts/sandbox_providers.py) for local production-mode registration testing. Seeded demo logins are `admin@example.com` (Admin), `retailer-a@demo.lenden.invalid` / `retailer-b@demo.lenden.invalid` (Retailers), and `supplier-a@demo.lenden.invalid` / `supplier-b@demo.lenden.invalid` (Suppliers), using `LENDEN_DEMO_PASSWORD`. The API serves its OpenAPI contract (138 paths) at `/openapi.json` and the interactive reference at `/docs`.

| Features | Demonstration and evidence | Production dependency |
| --- | --- | --- |
| 1 | Supports both **Demo registration** (`LENDEN_ENV=demo`) and production hosted e-KYC session/callback, mismatch assistance, SMS OTP, Bangla/English OCR field parsing, optional issuer auto-approval, multi-item corrections, profile edits, staff invite/OTP confirmation, and post-approval proprietor renewals. | Configure live vendor credentials (`EKYC_*`, `SMS_*`, `LICENCE_ISSUER_*`, `STORAGE_*`) at deployment time. |
| 2 | Add a store product, receive 24 units, assign/list/delete piece and 12-unit carton barcodes, look up enriched barcode stock details, sell a carton and record one damaged unit. The balance must be 11. | Validate representative printed barcodes and camera performance on shop devices. |
| 3–6 | Filter via `/catalogue/filters` and `service_area`, check out products from two suppliers, inspect order policy flags, update supplier order policies, patch stock as a non-pricing rep, manage promotions, fulfil partial quantities and approve quoted replacements. | Confirm the catalogue and service areas with participating suppliers. |
| 7–8 | Confirm each shop entrance, assign and notify an approved driver, navigate to the saved entrance, submit actual units with driver-attributed history and confirm retailer receipt once. | Configure and field-test a road routing service (`OSRM_BASE_URL`) with Bangladesh coverage. |
| 9–10 | Follow a shortage through complaint (shared session DI) and return (`staff_pricing` gated on financial remedies, validated settlement references, idempotent claims). | Payment verification and reconciliation belong to features 11 and 14. |

The earlier backend baseline (**89 passed** across [test_profiles.py](backend/tests/test_profiles.py), [test_inventory_returns.py](backend/tests/test_inventory_returns.py), [test_fleet.py](backend/tests/test_fleet.py), [test_feature1_verification.py](backend/tests/test_feature1_verification.py), [test_features_2_to_10_updates.py](backend/tests/test_features_2_to_10_updates.py), [test_release_workflow.py](backend/tests/test_release_workflow.py), and existing feature tests) passed. The full Alembic roundtrip through 0012 was tested previously. Later migrations were tested separately through 0012 → 0013 → 0012 → 0013, 0013 → 0014 → 0013 → 0014 and 0014 → 0015 → 0014 → 0015.

### Browser regression checks

Run against a disposable demo database. The [Playwright suite](frontend/e2e/demo.spec.ts) creates accounts, orders and a route, changes demo data and stages a renewal. It expects the original accepted order #2 on a freshly seeded database. After following the isolated demo setup in README, serve the frontend with `npm run dev -- --host 127.0.0.1 --port 5194 --strictPort`. Set `LENDEN_API_ORIGIN` before starting Vite if the API uses a port other than 8020. In another terminal under frontend, set the same `LENDEN_DEMO_PASSWORD`, use `$env:LENDEN_BROWSER = 'msedge'` for installed Edge or install Chromium via `npx playwright install chromium`, then run `npm run test:e2e`.

The pre-Module 3 baseline passed 27 browser tests in Edge on December 14. Coverage includes separate supplier pages, draft duplication, filtered CSV downloads, spreadsheet formula escaping, photo persistence and removal, driver photo registration and navigation history. The driver walkthrough covers a phone invitation, licence submission, private admin download and approval, suggested grouping of two retailers, phone login, in-app notification, optimization and removal of access on reassignment. Backend tests cover off-duty exclusion, capacity, duplicate bookings, expired licences, lockout, rejection, reapplication and production-mode SMS with a simulated gateway. Migrations 0013 and 0014 were each rolled back and reapplied on an isolated database. Added mobile registration with simulated GPS, map clicks and pasted coordinates, scoped Shop ID filtering with fixture orders, invalid PDF handling and a two-page PDF crop. Coverage includes the bilingual demo entry flow, form focus and labels, account switching, mobile action visibility, Bangla phone entry, simulated production sign-in, supplier order review, route capacity and dates, return selection, admin evidence and renewal controls, pack pricing, right-aligned stock, simulated delivery stages, pinned navigation, cart persistence, order history and Buy again, role selection, mobile two-supplier checkout, verified navigation, supplier policies and shop routes, admin restore, driver credentials and directions, provider outage and retries, pack barcode lifecycle, mobile weighed sales and liquid purchases, offer lifecycle renewal uploads, filter resets and mobile receipt submission with simulated delivery responses. The bundled face model rejected an image containing no face. Matching, mismatch and gesture transitions used synthetic landmarks and video. Physical camera accuracy and production identity assurance remain unverified. The frontend production build passed with a large-chunk warning. Lint completed with 26 warnings. Backend tests emitted two dependency deprecation warnings.

## Module 3 — integrated features

Integration checks covered 129 backend tests across runs and 29 passing browser tests.

11. **Payments and settlement.** Choose full online payment, cash on delivery, advance plus cash, advance plus credit or full credit at checkout. Each supplier order snapshots its own terms, initially 20% and 14 days. After supplier acceptance and replacement decisions, the retailer pays the required amount before dispatch. Simulated channels include bKash, Nagad, Rocket, Visa and Mastercard. An idempotent payment request records a held or failed attempt. Complete proof and receipt release the simulated funds. Incomplete deliveries and excess payments require review. Cancellation can show refund pending. The simulator moves no funds. SSLCOMMERZ configuration and validation checks are preparation only. Merchant onboarding, callback handling, hosted checkout, refunds and payouts are not active.

    The driver collects cash at the shop. The driver and retailer enter amounts independently. Both must match the expected cash amount to credit the retailer. The supplier acknowledges handover separately after delivery confirmation. A mismatch enters the admin cash queue. Admin records the reason and requests fresh confirmations, retaining previous entries. Cash never enters online escrow.
12. **Credit ledger.** Credit is per supplier order. The deadline defaults to 14 days after invoice issue, ending on the due date in Dhaka. Suppliers can set 1–90 days and 1–99% advance for future orders. Click a profile name or photo to see standing. A payment is due soon within three days, overdue from day one, seriously overdue after seven days and critical after 14 days. Over the previous 180 days, delays of 1–3, 4–7, 8–14 and 15+ days deduct 5, 10, 15 and 25 points respectively. Five consecutive on-time settlements recover up to 10 points. A verified receipt denial costs 50. Scores under 40 or outstanding debt over 14 days late pause new credit. Suppliers see the rating and warning on their own orders. Invoice history stays private. The legacy reputation endpoint remains separate. Retailers can request quantity corrections with evidence for admin review.
13. **Sales heatmap.** Supplier product, brand, category and date filters use recorded sales. At least two distinct shops must contribute to an area or product bucket. Only explicit, revocable retailer permission enables individual drill-down. The map uses approximate neighbourhood centres. Entrance pins help suggest an area during registration and are never returned by the heatmap. Unmapped areas remain in the list.
14. **Invoicing and reconciliation.** Open an order reference to see its products, history, delivery, payments and invoice. Drivers have a limited assigned-order view. Complete matching driver proof and retailer receipt issue one invoice and add missing stock entries. Disputed, high-risk or mismatched deliveries need independent inspection. Admin assigns the agent under Inspections. After agent evidence, the retailer confirms quantities under Credit ledger. Open an invoice to download the English or Bangla PDF. The payment and ledger views include simulated settlement for new test orders. Accounting records and official receipts exclude test payments. Earlier orders preserve their separate simulator history.

## Later scope

15. Notifications, read status and preferences.
16. Administration, permissions and audit history.

Live gateway checkout, provider-held funds, refund processing and actual supplier payouts require a separate provider agreement and verified callbacks. See [decision.md](decision.md) for the design and limits.

## Retailer workflow details

Stock & receipts starts with barcode scanning or manual entry. In Record movement, a recognized scan looks up the shop's saved item and pack size automatically. The scan itself never changes stock. An unknown code can be linked under New product / barcode. One product can have multiple codes for different pack sizes. Camera access requires permission and a secure browser context such as localhost or HTTPS.

Delivery responses expose receipt_state. Normal deliveries move from in_transit to ready to confirmed. For exceptions, review, assigned and witnessed distinguish the steps of independent inspection. The retailer confirms routine deliveries in the order panel, including from Invoices & payments. The supplier can see payment and delivery status but cannot confirm on behalf of the shop. Reopening a confirmed order displays its invoice.

The profile uses green for healthy accounts, orange for upcoming payments or caution, and red for severe overdue, restricted or high-risk accounts. The text and icon remain visible alongside the score.

## 2026-12-15 · Grocery workspace and payment balances

The local catalogue contains 38 packaged products across 11 suppliers. See README.md for logins and the PRAN delivery walkthrough. Stock counts individual sale units. The retailer’s bottom-right scanner opens in place, looks up shop-specific barcodes, supports first-time linking and pack sizes, and requires confirmation for each movement. An unknown barcode must never create stock automatically. Physical package codes must be checked before linking.

Order details, the invoice list, accounting view, bilingual invoice exports and credit balances must agree on remaining amounts. After a ৳200 payment on a ৳240 delivered credit invoice, the next payment defaults to ৳40. After settlement show Paid in full and no payment deadline. Online selections record local transactions only. Cash requires matching collection and receipt amounts.

## 2026-12-15 · Feature 13, Phase 1

Supplier → Sales heatmap offers heat and marker views, map fit, area search and selection, product rankings, units per shop, share of visible sales, reporting shops and sale counts. Filters cover date range, brand, product and category. Dates are inclusive in Asia/Dhaka. Apply the two-shop minimum separately to each area and each product in an area. Hidden areas have no map coordinates or totals. Individual sharing is separate from the aggregate map.

Retailer → Profile → Privacy & Data Sharing provides supplier search and explicit grant or revoke switches. The supplier view remains restricted at the API and navigation layers. Registration suggests a nearby neighbourhood from public centres and accepts manual corrections. The 12 supported Dhaka localities are listed in backend/app/services/neighbourhoods.py. Nearby-centre suggestions are approximate. The local workspace has 38 retailers and 11 suppliers. Phase 2 work is listed in decision.md.

## 2026-12-15 · Feature 13, Phase 2

Sales heatmap supports Today, 7, 30 and 90 days, this month and custom dates. Select an area, add up to two comparisons and export the summary as CSV. Ranges of 1–366 days include daily sales and an immediately preceding comparison of equal length. A gap represents unavailable or suppressed data. Totals may include more sales than the visible daily points. Live offer counts refer to the current catalogue.

Migration campaigns_0018 adds start and area fields to offers plus nullable campaign IDs on order and replacement lines. Both supplier promotion entry points support all, one or several areas. Publication starts no earlier than the submission time. End dates include the chosen local day. Catalogue list and detail, recommendation orders, cart, order edits, replacement proposals and checkout use area-aware pricing. A mismatched expected unit price returns HTTP 409 before orders are committed. Price and eligibility remain server decisions.

GET /supplier/analytics/campaigns/{offer_id} is restricted to the owning supplier. Participating shops and ordered packs cover non-cancelled, non-rejected orders using the campaign and approved replacements. These are order quantities, not fulfilled quantities. Before/during retail unit totals require two shops per matched neighbourhood in both windows. A missing comparison is never treated as zero. Changes are observational. Reporting uses the shop's current registered area.


## Area offer suggestions and Features 15–16 · 15 December 2026

- Supplier → My Products or Sales heatmap → Create area offer. Suggest an editable product-specific code and customer-facing offer title. Show a preview, preserve manual edits, and reject a duplicate product code in the editor.
- Retailer and supplier → Notifications → View all notifications. Search loaded history by text, date, read status or type, load older records, mark one or all read, reopen as unread and follow the relevant record. Use Profile or the bell to control order, stock, delivery, payment, complaint, offer and sound preferences. Security alerts cannot be muted.
- Admin → Overview, Users & permissions, Business applications, Driver applications, Complaints & disputes, Payments & inspections and Activity log. Support account lookup, role filtering, account details, reasoned access changes, searchable history, CSV export of shown events and a separate review record for suspicious activity.
- Apply Alembic revision activity_0019 after campaigns_0018. Business inbox endpoints are under /activity with /stream, /read and /preferences. Admin-only endpoints are /admin/accounts, /admin/accounts/{kind}/{uid}, /admin/activity and /admin/activity/{event_id}/review. Inbox reads and changes are recipient-scoped. User and driver IDs have separate namespaces. Historical transactions are retained. Audit history begins with installation.


## Presentation deployment and stock alerts (16 December 2026)

- The Vercel site runs the prototype. The browser loads the local comparison model when a portrait or PDF is chosen. A completed capture still requires the server to accept the result. Real payments, settlements and official identity checks remain outside this release.
- Inventory and the notification sweep share the same visible catalogue, 30-day sales window and lead-time calculation. Round pieces up to whole units and kilograms or litres up to 0.001. At or below the threshold, respect minimum packs, the 100,000 pack ceiling and supplier availability. Only the interactive budget view applies a retailer-entered budget. Expired recommendations leave the unread count. Refresh active pack counts without duplicate messages.
- Vercel calls GET `/api/cron/reminders` daily at 18:05 UTC (00:05 Bangladesh time, subject to scheduling delay). Production requires a private `CRON_SECRET`. The endpoint rejects missing or incorrect credentials. Inbox activity retains its once-per-minute refresh and the standalone server retains its periodic worker.
- For a separate development API set `LENDEN_LOCAL_API_ORIGIN` in the ignored frontend .env.local. A non-default explicit `LENDEN_API_ORIGIN` overrides it for isolated tests. Registration distinguishes an unreachable service from a server error.

## Workspace revision (16 December 2026)

This section supersedes the previous mobile horizontal navigation and always-expanded maintenance controls. Desktop uses a 215 px navigation column and a fluid main column from first login. Shared stock scanner styles must load even when inventory has never opened. At 850 px or less, retailer, supplier and admin use a fixed role-specific dock with More for profile and secondary pages. Keep the retailer cart reachable while scrolling. Enforce staff permissions on mobile and desktop.

| Workflow | Required behaviour |
| --- | --- |
| Catalogue and orders | Single-row brand strip, compact categories, current offers, up to four recent repeat products and pack quantity controls. Repeat purchase requires cart review. Show meaningful empty states, status milestones and order actions. |
| Stock | Collapsible barcode entry precedes search. Highlight low quantities. Reorder opens a review. GET /inventory/items returns nullable days_remaining, rounded to one decimal using current quantity times observation days divided by units sold over the rolling 30-day window. |
| Verification | Separate trading access, phone, identity and document status. Group proprietor changes and staff permissions. Preserve proof and verification history. |
| Invoices | Show outstanding balance, amounts due from today through six days ahead, and overdue amounts before today. Use Bangladesh dates, exclude settled amounts, retain receipts and bilingual downloads. |
| Supplier | Filter pending, eligible, travelling and completed-today orders. Keep secondary product actions in a menu. Show ready, assigned and completed routes separately. Display capacity usage, shop map and approximate travel and service minutes. |
| Driver | GET /driver/profile includes available. GET /driver/routes includes completed stop counts. Stop detail includes nullable cash_to_collect for unrecorded COD collections. Supplier route stops include delivered. Prioritize the next shop, navigation, cargo and proof. |
| Analytics | Collapse advanced mobile filters. Map selection opens an area sheet with sales, reporting shops, previous period comparison where available and the area offer action. |
| Admin | Show pending actions, a clear queue indicator, named account references and activity filtering. Existing authorization and audit scope apply. |

The pack selector uses the selected quantity plus packs already in the cart for promotion eligibility. Compute the same rounded unit price in the banner, product card and checkout. A banner advertises its stated threshold. Cards without sufficient quantity show the regular price. Inventory-only staff may scan stock but must not see add-to-cart actions, repeat purchases or a cart shortcut. Test both languages and fresh desktop sessions before publication.


## Daily workflows · 16 December 2026

These decisions supersede earlier behaviour.

- Registration and verification read the business name and trade licence number from PDFs, JPEGs and PNGs up to 5 MB. Use text from up to four PDF pages or English and Bangla OCR on the first page or picture. Check the editable results before submission. A changed licence needs new evidence.
- Visiting a section marks only the signed-in recipient’s notifications for that section read. Keep manual bell controls and pending tasks separate.
- Selecting a replacement fills the unconfirmed pack count. Show the alternate product and price in order details and require the retailer’s decision before payment and dispatch.
- Only Invoices & payments lists invoices. Include supplier online payments before invoicing with shop, order, channel, amount and state. The bilingual ledger keeps totals, standing, order details and corrections.
- Driver counts reflect stops on the selected route regardless of date. Proof completes the stop. Show cargo once.
- Save optional custom or suggested brand, opening stock and barcode together. Scanning or entering the barcode prepares the sale amount. Record sale deducts stock. Use the receipt, credit note or transaction number for a completed return.
- Apply store_brand_0020 before the inventory API update. It adds the nullable local_brand column on inventory_stock_balances.


## 16 December 2026 · Guided orders and receipt

1. Open the selected ledger order immediately. Show the next role-specific action and refresh active order and tracking views. Supplier assignment preselects order, area and date.
2. For outside products suggest a seven-day shortfall from store sales, editable in stock units. Keep the supplier pack calculation for catalogue goods.
3. Payment choices show provider logos and use only LD42 locally. Confirm online payments immediately in the prototype. Cash advances require supplier acknowledgment. Show ADV invoices, balances and bilingual downloads to both owners. Link to the final invoice without counting the advance twice.
4. Require a shop-generated delivery code at driver proof. Enforce ownership, assigned driver, arrival, five-minute expiry, five attempts, 30-second resend delay and single use. Keep stock acceptance separate from handoff.
5. Lock repeat reports during review. Send the remedy preference to Complaints. Review shortages at inspection. For received products, link to Returns and support a one-time adjustment from completed refunds or credit notes.
6. Deploy handoff_0021 after store_brand_0020. The new orders columns are delivery_challenge, advance_document and cash_request.


## 2026-12-16 — Operations update (operations_0022)

1. Inventory → Reorder → select payment terms per supplier item → submit → order details. Checkout also requires a choice. Outside purchases stay local.
2. Deliveries → Drivers shows today's availability, scheduled dates and active area. The driver can share location during a trip. A fresh pin opens in Maps. The last completed stop frees the driver even while retailer inspection is pending.
3. Complaints → Missing items records product and missing units. Example with 12 dispatched and 6 received, report 6 missing. Supplier requests a count, driver replies on the routes screen. If proof and statement both say 12, supplier can refer evidence to admin. Admin may dismiss, confirm (−50 points once per order) or reverse. Conflicting counts require shortage resolution. See decision.md for Feature 12 credit policy.
4. After signup, Business verification → Scan trade licence accepts PDF, JPEG and PNG alongside NID verification. Review both extracted fields before submitting. An unreadable or unrelated document cannot approve trading.
5. Payments → Due payments, Advance payments or All invoices. After return approval and handover, choose Receive refund and a method. A ৳60 return against ৳240 fully paid leaves ৳180 net paid, ৳180 adjusted total and zero due. If ৳40 was due, ৳40 clears debt and ৳20 is refunded. Both parties can check the return, invoice and order. Payment rails remain internal to the prototype.


## 2026-12-17 — Current workflows and release checks

* Before losing access, use the header key icon and save the one-time key securely. Forgot password works on email and driver sign-in. Use the key or a code from a configured recovery provider. Reset invalidates other sessions.
* Supplier promotion editor supports exact pack prices and percentage offers with qualifying quantities. Compare catalogue, order, advance and invoice snapshots. Check both PDF languages. Due payments contains open final invoices. Active advances contains outstanding pre-delivery balances. Payment history retains closed invoices and original advance documents.
* Driver enters the retailer's delivery code, then the shop reviews the goods in order details. Confirm delivery & add stock posts complete receipt once. Missing or damaged goods go to Report Issue. Review mismatched quantities through inspections before posting. After delivery and full payment, View invoice opens that order's invoice.
* For COD the retailer records cash paid, the driver records cash collected and the supplier confirms handover. A supplier sees the first report even before a match. Driver cash tasks survive route completion. Record matching partial amounts on both sides to leave a balance. Admin handles disagreements. Retest old pending orders through the assigned driver.
* Business ledger replaces the order picker. Use date presets or custom dates, transaction filters and Export CSV. Retailer stock uses known costs. The journal distinguishes value from money moving. Cash pending handover, outstanding debts and verified disputes stay visible. Credit details explain rating changes. Access invoice actions through the order or Invoices & payments. The targeted correction and inspection forms remain available.
* For a new shortage report, review proof, original and reported counts, actual discounted value, driver ID, photos and history in Complaints. The supplier may reply or escalate without asking the driver. The admin records an evidence-based decision and can reverse a penalty. Keep undisputed sums payable.
* Main entry points are backend/app/controllers/{recovery,journal,purchases,delivery,quantity_reviews}.py, backend/app/services/{catalogue,ledger,standing}.py and frontend/src/components/{Recovery,Journal,OrderSheet,InvoicesPaymentsTab,QuantityReview}.tsx. Shared UI rules live in frontend/src/polish.css. Migrate through pricing_0024 before switching builds.
* Release gates include isolated PostgreSQL workflow tests, browser coverage for role navigation and mobile widths, proof, receipt, online and COD, document autofill, CSV, notifications and both recovery screens, plus lint and a production build. Live email, SMS and money transfer require external services.

## 2026-12-17 — Case queues and cross-role UI

* Complaints and returns use CaseRow.tsx, caseLabel.ts, cases.css and ComplaintsReturnsTab.tsx. Search accepts formatted order numbers, Bangla digits and business text. Filters and sorting apply to the visible list and CSV. A queue without cases hides export and filters. A filtered list with no results offers a reset.
* Selecting a case expands it inline with a keyboard-accessible toggle. A complaint links to its order, delivery evidence, replies, decisions and permitted actions. QuantityReview.tsx retries unavailable evidence and keeps evidence separate from decisions. A received-goods complaint can start a return limited to receipts for the order.
* A supplier reviews one pending return at a time. The retailer records handover after approval. Only a handed-over refund asks for a payment method. Non-cash remedies retain their receipt reference. Show the recorded outcome and link adjusted returns to the invoice. OrderSheet.tsx opens invoice links at the invoice and ordinary order links at the order summary.
* StockEntry.tsx separates quantity and price inputs. Activity.tsx, ProfilePhoto.tsx, Administration.tsx and DeliveryRoutingTab.tsx use clearer labels, status feedback and compact layouts. Bangla coverage includes case states, profile balances, administrative actions, area analytics and offers. User-entered names, evidence, references and descriptions stay as recorded.
* Regression coverage includes frontend/e2e/cases.spec.ts with controlled case responses, demo.spec.ts for order through inspection, payment history and bilingual PDFs, and market.spec.ts for branded inventory, map filtering, access controls and cash handover. Use separate local seed databases for the two catalogues. The browser tests accept LENDEN_UI_URL and LENDEN_BROWSER.


## Payment reconciliation · 2026-12-17

Invoice lists, detail, order summaries and PDFs use net paid after refunds and the same balance due as the ledger. The API exposes verified_paid separately. Filter invoice status before pagination using account balances. Show pending online funds, confirmed cash advances and remaining prepaid order balances before delivery. Refresh visible ledgers, statements and invoice lists every 15 seconds, on focus, visibility restoration and finance events. Keep driver cash separate until handover.

## Complaint evidence · 2026-12-17

Report Issue and Open Complaint accept one optional JPEG or PNG from the retailer. Save the photo and complaint in the same transaction. A retailer can also attach a photo later if the complaint is unresolved and has no retailer photo. Show the photo in case details to the parties and authorized reviewers. Reject uploads by suppliers and prevent replacement.

## Face matching and payment settlement · 2026-12-18

Face checks require a usable 1024-value descriptor and at least 16 samples over 10 seconds. Initial thresholds are 0.48 similarity, 0.58 minimum cosine and 0.62 median cosine. These are prototype thresholds with no validated false acceptance rate. A mismatch or inconclusive result cannot grant a pass. Show green, red and amber outcomes in English and Bangla. The prototype API requires aggregate scan metrics on success. It never receives images or face vectors.

Confirming complete delivery releases eligible simulated payments in the invoice transaction. Balance payments must reconcile before commit. Calculate remaining payment from the account balance with any unreleased amount shown separately. Partial payments reduce both parties’ balances. Reject zero and excess COD amounts, block collection for credit/online orders and preserve the original checkout terms. Retry eligible held records under order locks on scheduled maintenance. Do not charge a held amount again.

## Shortage reconciliation · 2026-12-18

Use Complaints → Report the received quantity for an older open case. The supplier chooses Approve received quantity or escalates for admin review. Once approved, the retailer chooses Confirm adjusted delivery. Check all other lines before accepting. One structured shortage per order is supported. Reuse matching stock receipts and block conflicting returns or corrections. Both invoice views and statements reflect net paid after refunds.

Completed routes retain cash tasks until handover. Record the amount actually collected. A mismatch requires cash review. Admin inspections shows held payments, missing confirmations and unresolved counts. An advance on a shipment still in transit stays held.

Example with a unit price of ৳121.50 and 28 accepted out of 30 produces a ৳3,402 invoice. A released ৳729 advance leaves ৳2,673. If both parties confirm the previously reported ৳2,916 cash, the prototype records a ৳243 refund. This does not initiate a bank transfer.

## Multi-product reconciliation · 2026-12-18

- POST /orders/{id}/complaints accepts a shortages array of line_id, product_id and missing, or the original single shortage. Reject duplicate products on the same line. Approval and settlement require the same ordered counts for multi-product cases. Unlisted products must be complete. One settled shortage report per order is supported.
- Ledger, payments and invoices share account_balance. For an existing invoice, record an accepted-units correction for each changed line. For a new invoice, bill accepted quantities. Preserve the original delivery proof. A stock correction links to its complaint through shortage_case_id and the movement API labels it shortage_adjustment. Existing stock direction constraints stay intact.
- POST /retailer/orders/{id}/refund-received and /retailer/returns/{id}/refund-received record receipt of an already processed refund. Repeated acknowledgements do not change net payment or post another refund. Credit-only adjustments do not require a receipt.
- GET /workspace/actions returns permitted business tasks. Drivers use assigned routes and cash confirmations. GET /admin/payment-discrepancies groups delivered-order exceptions for investigation, including inconsistent invoice totals, unresolved cash, outstanding refunds and quantity discrepancies. Three or more active complaints trigger a review signal on linked open quantity cases. It is not a fraud decision.
- Invoice search filters the selected payment view by order, business, product or invoice. Complaint photographs load on opening a case. Routine polling uses photos=false. The browser pauses background refreshes on hidden tabs where supported.
- Database revision reconciliation_0025 follows pricing_0024. Deploy the revision before the app. The web database is lenden_web on br-purple-dawn-biv6qoyb. Never use a production database for test runs.
- Tests cover duplicate submissions, the two-product workflow before and after invoicing, return acknowledgements, and matching supplier and retailer balances. Browser fixtures run separately for the grocery and legacy catalogues. Camera scenarios use controlled inputs. Payment records are prototype entries.


## File storage

Optional Supabase storage uses lenden-public for approved raster assets and lenden-private for documents, profile photos and complaint evidence. Server-only access uses SUPABASE_SECRET_KEY. VITE_SUPABASE_ASSETS enables public URLs with local fallback. Legacy inline images remain readable. Deployment requires verified copies and live access checks.
Production targets the Singapore project fbzelesjtpmahaaeiwvb. New private uploads use Supabase. Legacy photos still render from retained Neon bytes.


## Supabase public image cleanup

79 verified public images now load directly from Supabase with a local SVG placeholder. Payment logos, local SVG branding, fonts, model files and credits remain bundled. This supersedes the VITE_SUPABASE_ASSETS toggle and local duplicate fallback. See backend/scripts/public-assets.json for SHA-256 checksums.

## Administrator access and active delivery contact

Administrators sign in at /admin/login with a tab-scoped session. The public business login rejects administrator credentials. Both endpoints verify roles on the server. No public navigation links to the admin form.

Order details offer phone and SMS links to the assigned driver during on_route and arrived only. Access requires the order's supplier or retailer and delivery permission for staff. Calls and messages use the device's apps. Existing driver location sharing remains opt-in and supplier-only.

## Driver contact in Order Details

Supersedes the active-only contact rule. The assigned driver's phone number and Call remain visible to the order's retailer and supplier after delivery and settlement, using the completed route assignment. SMS ends at delivery for non-cash orders and stays available through pending cash handover for COD. Cancelled and rejected orders, suspended drivers and unauthorized viewers are excluded.

## 2026-12-19 — Delivery chat and location
Migration delivery_chat_0026 adds delivery_conversations, delivery_messages and delivery_message_reads. GET and POST /delivery/messages and /driver/delivery/messages serve authorized participants. Retry IDs prevent duplicate sends. Status messages, unread counts, quick replies and typing indicators are scoped to one order.
Start location sharing with permission on the active leg. Refresh approximately every 12 seconds while the driver keeps the page open. Show the current stop to its retailer and fleet positions to the supplier. Treat positions older than a minute as stale. Stop sharing on delivery or opt-out. Arrival estimates use distance and assumed speed, without traffic. Test reassignment, cancellation, delivery, COD handover and credit separately.

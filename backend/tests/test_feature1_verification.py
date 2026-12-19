from typing import Annotated

from fastapi import Depends
from httpx import Headers
import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.auth import password_hasher, retailer
from app.main import app
from app.models.core import Business
from app.models.verification import VerificationReview

VALID_PDF = b"%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n"
VALID_PNG = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x02\x00\x00\x00\x90wS\xde"


@pytest.fixture(autouse=True)
def verification_env(monkeypatch, tmp_path):
    monkeypatch.setenv("OTP_DEV_MODE", "true")
    monkeypatch.setenv("UPLOAD_DIR", str(tmp_path / "uploads"))


@pytest.fixture
def retailer_only_route():
    path = "/_test/retailer-only"

    @app.get(path)
    def _retailer_only(business: Annotated[Business, Depends(retailer)]):
        return {"id": business.id, "role": business.role}

    try:
        yield path
    finally:
        app.router.routes[:] = [
            route for route in app.router.routes if getattr(route, "path", None) != path
        ]
        app.openapi_schema = None


def registration_payload(**overrides):
    payload = {
        "account_type": "retailer",
        "business_name": "Dhaka Fresh Mart",
        "owner_name": "Tariqul Islam",
        "email": "fresh.mart@example.com",
        "password": "StrongPassword123!",
        "phone": "01712345678",
        "address": "House 12, Road 4, Mirpur",
        "area": "Mirpur",
        "trade_license_no": "TL-2026-12345",
    }
    payload.update(overrides)
    return payload


def register_account(client, **overrides):
    return client.post("/auth/register", json=registration_payload(**overrides))


def login_headers(client, email, password):
    response = client.post("/auth/admin/login" if email.split("@")[0] in ("admin","reviewer") else "/auth/login", json={"email": email, "password": password})
    assert response.status_code == 200, response.text
    return Headers({"Authorization": f"Bearer {response.json()['access_token']}"})


def create_admin(engine, password, email="admin@demo.lenden.invalid"):
    with Session(engine) as db, db.begin():
        admin = Business(
            name="LenDen Administrator",
            email=email,
            password_hash=password_hasher.hash(password),
            role="admin",
            verified=True,
            verification_status="approved",
            allows_pending_edits=False,
            allows_pending_cancellations=False,
        )
        db.add(admin)
        db.flush()
        return admin.id


def admin_verifies(demo, applicant):
    client, engine, password = demo
    email = "reviewer@demo.lenden.invalid"
    create_admin(engine, password, email)
    admin = login_headers(client, email, password)
    status = client.get("/verification/status", headers=applicant).json()
    assert not status["verified"]
    path = f"/admin/verification/{status['id']}/decision"
    assert client.post(path, headers=admin, json={"decision": "approve"}).status_code in (409, 422)
    return client.post(path, headers=admin, json={
        "decision": "approve", "issuer_method": "Municipal register", "issuer_result": "Name and number confirmed"
    })


def upload_doc(client, headers, doc_type="trade_license", filename="license.pdf",
               content=VALID_PDF, content_type="application/pdf"):
    return client.post(
        "/verification/documents",
        headers=headers,
        data={"doc_type": doc_type},
        files={"file": (filename, content, content_type)},
    )


SCAN = dict(samples=30, duration_ms=10100, minimum=0.64, median=0.71)


def verify_phone(client, headers, *, demo_identity=True):
    sent = client.post("/verification/phone/send-otp", headers=headers)
    assert sent.status_code == 200, sent.text
    code = sent.json()["dev_code"]
    assert code is not None
    verified = client.post("/verification/phone/verify-otp", headers=headers, json={"code": code})
    assert verified.status_code == 200, verified.text
    assert verified.json()["phone_verified"] is True
    if demo_identity:
        assert client.post("/verification/identity/demo/success", headers=headers, json=SCAN).status_code == 201


def test_register_success_and_no_password_leaked(demo):
    client, _, _ = demo
    response = register_account(client, email="  Retailer.One@Example.COM  ")
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["email"] == "retailer.one@example.com"
    assert body["role"] == "retailer"
    assert body["verification_status"] == "pending"
    assert "password" not in body and "password_hash" not in body
    assert "StrongPassword123!" not in response.text


def test_register_duplicate_email_and_phone_share_message(demo):
    client, _, _ = demo
    first = register_account(client, email="dup@example.com", phone="01711111111")
    assert first.status_code == 201, first.text

    dup_email = register_account(client, email="DUP@example.com", phone="01822222222")
    dup_phone = register_account(client, email="other@example.com", phone="+8801711111111")
    assert dup_email.status_code == 409
    assert dup_phone.status_code == 409
    assert dup_email.json()["detail"] == dup_phone.json()["detail"]


def test_register_validation_errors(demo):
    client, _, _ = demo
    bad_phone = register_account(client, phone="0123")
    assert bad_phone.status_code == 422

    short_pw = register_account(client, email="short@example.com", phone="01712345679", password="TooShort1!")
    assert short_pw.status_code == 422
    assert "TooShort1!" not in short_pw.text

    supplier_no_tin = register_account(
        client, account_type="supplier", email="sup@example.com", phone="01712345680", tin=None,
    )
    assert supplier_no_tin.status_code == 422


def test_unverified_account_can_check_verification_but_not_protected_routes(demo, retailer_only_route):
    client, _, _ = demo
    assert register_account(client).status_code == 201
    headers = login_headers(client, "fresh.mart@example.com", "StrongPassword123!")

    status_resp = client.get("/verification/status", headers=headers)
    assert status_resp.status_code == 200
    assert status_resp.json()["verification_status"] == "pending"
    assert status_resp.json()["verified"] is False
    assert status_resp.json()["missing_documents"] == ["trade_license"]

    assert client.get(retailer_only_route, headers=headers).status_code == 403


def test_otp_lifecycle_rate_limit_and_attempt_cap(demo):
    client, _, _ = demo
    assert register_account(client, email="otp1@example.com", phone="01710000001").status_code == 201
    h1 = login_headers(client, "otp1@example.com", "StrongPassword123!")

    sent = client.post("/verification/phone/send-otp", headers=h1)
    assert sent.status_code == 200
    code = sent.json()["dev_code"]
    assert len(code) == 6 and code.isdigit()

    # Cooldown within 60 seconds
    assert client.post("/verification/phone/send-otp", headers=h1).status_code == 429

    wrong = "000000" if code != "000000" else "999999"
    assert client.post("/verification/phone/verify-otp", headers=h1, json={"code": wrong}).status_code == 400

    ok = client.post("/verification/phone/verify-otp", headers=h1, json={"code": code})
    assert ok.status_code == 200
    assert ok.json()["phone_verified"] is True

    # Reuse consumed code -> 400; send-otp when verified -> 409
    assert client.post("/verification/phone/verify-otp", headers=h1, json={"code": code}).status_code == 400
    assert client.post("/verification/phone/send-otp", headers=h1).status_code == 409

    # 6th attempt on a single OTP -> 429
    assert register_account(client, email="otp2@example.com", phone="01710000002").status_code == 201
    h2 = login_headers(client, "otp2@example.com", "StrongPassword123!")
    sent2 = client.post("/verification/phone/send-otp", headers=h2)
    assert sent2.status_code == 200
    code2 = sent2.json()["dev_code"]
    wrong2 = "000000" if code2 != "000000" else "999999"
    for _ in range(5):
        assert client.post("/verification/phone/verify-otp", headers=h2, json={"code": wrong2}).status_code == 400
    assert client.post("/verification/phone/verify-otp", headers=h2, json={"code": wrong2}).status_code == 429


def test_document_upload_validation_and_approval_lock(demo):
    client, _, _ = demo
    assert register_account(client).status_code == 201
    headers = login_headers(client, "fresh.mart@example.com", "StrongPassword123!")

    pdf_resp = upload_doc(client, headers, doc_type="trade_license", filename="tl.pdf", content=VALID_PDF)
    assert pdf_resp.status_code == 201, pdf_resp.text
    png_resp = upload_doc(client, headers, doc_type="shop_photo", filename="shop.png",
                          content=VALID_PNG, content_type="image/png")
    assert png_resp.status_code == 201, png_resp.text

    fake_pdf = upload_doc(client, headers, doc_type="other", filename="fake.pdf",
                          content=b"plain text disguised as pdf", content_type="application/pdf")
    assert fake_pdf.status_code == 415

    too_big = upload_doc(client, headers, doc_type="other", filename="big.pdf",
                         content=b"%PDF-1.4\n" + b"0" * (5 * 1024 * 1024 + 1))
    assert too_big.status_code == 413

    verify_phone(client, headers)
    submitted = client.post("/verification/submit", headers=headers)
    assert submitted.status_code == 200
    assert submitted.json()["verification_status"] == "needs_review"
    assert admin_verifies(demo, headers).status_code == 200

    after_approval = upload_doc(client, headers, doc_type="other", filename="extra.pdf", content=VALID_PDF)
    assert after_approval.status_code == 409


def test_submit_requires_phone_and_required_documents(demo):
    client, _, _ = demo
    assert register_account(client).status_code == 201
    headers = login_headers(client, "fresh.mart@example.com", "StrongPassword123!")

    missing_both = client.post("/verification/submit", headers=headers)
    assert missing_both.status_code == 409
    assert "trade_license" in missing_both.json()["detail"]["missing"]

    verify_phone(client, headers)
    missing_docs = client.post("/verification/submit", headers=headers)
    assert missing_docs.json()["verification_status"] == "needs_review"
    assert admin_verifies(demo, headers).status_code == 409


def test_happy_path_admin_approval_and_role_probe(demo, retailer_only_route):
    client, engine, password = demo
    assert register_account(client, trade_license_no="TL-2026-12345").status_code == 201
    headers = login_headers(client, "fresh.mart@example.com", "StrongPassword123!")

    verify_phone(client, headers)
    assert upload_doc(client, headers, doc_type="trade_license").status_code == 201

    submit_resp = client.post("/verification/submit", headers=headers)
    assert submit_resp.status_code == 200, submit_resp.text
    assert submit_resp.json()["verification_status"] == "needs_review"
    assert client.get(retailer_only_route, headers=headers).status_code == 403
    assert admin_verifies(demo, headers).status_code == 200

    status_resp = client.get("/verification/status", headers=headers)
    assert status_resp.status_code == 200
    assert status_resp.json()["verified"] is True

    assert client.get(retailer_only_route, headers=headers).status_code == 200

    with Session(engine) as db:
        business = db.scalar(select(Business).where(Business.email == "fresh.mart@example.com"))
        reviews = list(db.scalars(select(VerificationReview).where(VerificationReview.business_id == business.id)))
        assert len(reviews) == 2
        assert reviews[0].automatic is True
        assert reviews[0].decision == "needs_review"
        assert not reviews[1].automatic and reviews[1].reviewer_id and reviews[1].decision == "approved"
        assert reviews[0].reviewer_id is None

    # Approved supplier is still blocked from retailer-only probe
    sup_headers = login_headers(client, "supplier-a@demo.lenden.invalid", password)
    assert client.get(retailer_only_route, headers=sup_headers).status_code == 403


def test_failing_auto_checks_route_to_needs_review(demo):
    client, _, _ = demo
    assert register_account(client, email="orig@example.com", phone="01710000010",
                            trade_license_no="TL-2026-12345").status_code == 201
    h_orig = login_headers(client, "orig@example.com", "StrongPassword123!")
    verify_phone(client, h_orig)
    assert upload_doc(client, h_orig, doc_type="trade_license").status_code == 201
    assert client.post("/verification/submit", headers=h_orig).json()["verification_status"] == "needs_review"
    assert admin_verifies(demo, h_orig).status_code == 200

    # Duplicate licence (case-insensitive) -> needs_review
    assert register_account(client, email="dup.lic@example.com", phone="01710000011",
                            trade_license_no="tl-2026-12345").status_code == 201
    h_dup = login_headers(client, "dup.lic@example.com", "StrongPassword123!")
    verify_phone(client, h_dup)
    assert upload_doc(client, h_dup, doc_type="trade_license").status_code == 201
    dup_submit = client.post("/verification/submit", headers=h_dup)
    assert dup_submit.status_code == 200
    assert dup_submit.json()["verification_status"] == "needs_review"
    assert any("already used" in r.lower() for r in dup_submit.json()["reasons"])
    assert client.get("/verification/status", headers=h_dup).json()["verified"] is False

    # Supplier with malformed 11-digit TIN -> needs_review
    assert register_account(
        client,
        account_type="supplier",
        email="badtin@example.com",
        phone="01710000012",
        trade_license_no="TL-2026-99999",
        tin="12345678901",
    ).status_code == 201
    h_sup = login_headers(client, "badtin@example.com", "StrongPassword123!")
    verify_phone(client, h_sup)
    assert upload_doc(client, h_sup, doc_type="trade_license").status_code == 201
    assert upload_doc(client, h_sup, doc_type="tin_certificate", filename="tin.png",
                      content=VALID_PNG, content_type="image/png").status_code == 201
    sup_submit = client.post("/verification/submit", headers=h_sup)
    assert sup_submit.status_code == 200
    assert sup_submit.json()["verification_status"] == "needs_review"
    assert any("12-digit" in r for r in sup_submit.json()["reasons"])


def test_admin_review_queue_download_approve_reject_and_resubmit(demo):
    client, engine, password = demo
    create_admin(engine, password)
    admin_headers = login_headers(client, "admin@demo.lenden.invalid", password)

    # First application: malformed licence -> needs_review -> reject -> re-upload + resubmit -> approve
    reg = register_account(client, email="manual@example.com", phone="01710000020",
                           trade_license_no="BAD").json()
    biz_id = reg["id"]
    h = login_headers(client, "manual@example.com", "StrongPassword123!")
    verify_phone(client, h)
    doc = upload_doc(client, h, doc_type="trade_license", filename="my_tl.pdf", content=VALID_PDF).json()
    assert client.post("/verification/submit", headers=h).json()["verification_status"] == "needs_review"

    queue = client.get("/admin/verification", headers=admin_headers)
    assert queue.status_code == 200
    assert any(item["id"] == biz_id for item in queue.json())
    assert all(item["role"] != "admin" for item in queue.json())

    detail = client.get(f"/admin/verification/{biz_id}", headers=admin_headers)
    assert detail.status_code == 200
    assert detail.json()["id"] == biz_id
    assert len(detail.json()["documents"]) == 1
    assert len(detail.json()["reviews"]) == 1

    download = client.get(f"/admin/verification/{biz_id}/documents/{doc['id']}", headers=admin_headers)
    assert download.status_code == 200
    assert download.content == VALID_PDF
    assert "attachment" in download.headers["content-disposition"]
    assert download.headers["x-content-type-options"] == "nosniff"

    # Reject without reason -> 422
    assert client.post(
        f"/admin/verification/{biz_id}/decision", headers=admin_headers, json={"decision": "reject"},
    ).status_code == 422

    # Reject with reason -> rejected
    rejected = client.post(
        f"/admin/verification/{biz_id}/decision",
        headers=admin_headers,
        json={"decision": "reject", "reason": "Trade license scan is blurry."},
    )
    assert rejected.status_code == 200
    assert rejected.json()["verification_status"] == "rejected"

    # Case 11: rejected business can upload a document and submit again
    assert upload_doc(client, h, doc_type="shop_photo", filename="clear.png",
                      content=VALID_PNG, content_type="image/png").status_code == 201
    resub = client.post("/verification/submit", headers=h)
    assert resub.status_code == 200
    assert resub.json()["verification_status"] == "needs_review"

    # Approve -> verified true
    approved = client.post(
        f"/admin/verification/{biz_id}/decision",
        headers=admin_headers,
        json={"decision": "approve", "issuer_method": "Registry", "issuer_result": "Confirmed"},
    )
    assert approved.status_code == 200
    assert approved.json()["verification_status"] == "approved"
    assert client.get("/verification/status", headers=h).json()["verified"] is True

    # Deciding on an already-approved business -> 409
    assert client.post(
        f"/admin/verification/{biz_id}/decision",
        headers=admin_headers,
        json={"decision": "reject", "reason": "Too late to reject now."},
    ).status_code == 409


def test_authorization_and_document_isolation(demo):
    client, engine, password = demo
    create_admin(engine, password)
    admin_headers = login_headers(client, "admin@demo.lenden.invalid", password)
    retailer_headers = login_headers(client, "retailer-a@demo.lenden.invalid", password)
    supplier_headers = login_headers(client, "supplier-a@demo.lenden.invalid", password)

    reg_a = register_account(client, email="biza@example.com", phone="01710000030").json()
    reg_b = register_account(client, email="bizb@example.com", phone="01710000031",
                             trade_license_no="TL-2026-54321").json()
    h_a = login_headers(client, "biza@example.com", "StrongPassword123!")
    h_b = login_headers(client, "bizb@example.com", "StrongPassword123!")
    doc_a = upload_doc(client, h_a, doc_type="trade_license", filename="a.pdf").json()
    doc_b = upload_doc(client, h_b, doc_type="trade_license", filename="b.pdf").json()

    assert [d["id"] for d in client.get("/verification/documents", headers=h_a).json()] == [doc_a["id"]]
    assert [d["id"] for d in client.get("/verification/documents", headers=h_b).json()] == [doc_b["id"]]

    # Mismatched business_id / document_id -> 404
    assert client.get(
        f"/admin/verification/{reg_a['id']}/documents/{doc_b['id']}", headers=admin_headers,
    ).status_code == 404

    # Unauthenticated -> 401
    assert client.get("/verification/status").status_code == 401
    assert client.get("/admin/verification").status_code == 401

    # Retailer and supplier get 403 on every /admin/verification route
    for actor in (retailer_headers, supplier_headers):
        assert client.get("/admin/verification", headers=actor).status_code == 403
        assert client.get(f"/admin/verification/{reg_a['id']}", headers=actor).status_code == 403
        assert client.get(
            f"/admin/verification/{reg_a['id']}/documents/{doc_a['id']}", headers=actor,
        ).status_code == 403
        assert client.post(
            f"/admin/verification/{reg_a['id']}/decision",
            headers=actor,
            json={"decision": "approve"},
        ).status_code == 403

    # Admin gets 403 on /verification/*
    assert client.get("/verification/status", headers=admin_headers).status_code == 403
    assert client.post("/verification/phone/send-otp", headers=admin_headers).status_code == 403
    assert client.post(
        "/verification/phone/verify-otp", headers=admin_headers, json={"code": "123456"},
    ).status_code == 403
    assert upload_doc(client, admin_headers).status_code == 403
    assert client.get("/verification/documents", headers=admin_headers).status_code == 403
    assert client.post("/verification/submit", headers=admin_headers).status_code == 403


def test_regression_pending_login_and_seeded_demo_accounts(demo):
    client, engine, password = demo
    assert register_account(client, email="pending@example.com", phone="01710000040").status_code == 201
    login_resp = client.post(
        "/auth/login",
        json={"email": "pending@example.com", "password": "StrongPassword123!"},
    )
    assert login_resp.status_code == 200
    assert "access_token" in login_resp.json()

    with Session(engine) as db:
        for alias in ("retailer-a", "retailer-b", "supplier-a", "supplier-b"):
            biz = db.scalar(select(Business).where(Business.email == f"{alias}@demo.lenden.invalid"))
            assert biz is not None
            assert biz.verified is True
            assert biz.verification_status == "approved"


def test_production_ekyc_session_callback_nid_repeat_and_ttl(demo, monkeypatch):
    import hashlib
    import hmac as _hmac
    import json
    from urllib.parse import urlparse
    from app.services.adapters import identity_provider
    from app.services.identity import default_receipt_ttl_seconds

    client, engine, password = demo
    monkeypatch.setenv("LENDEN_ENV", "production")
    monkeypatch.delenv("IDENTITY_RECEIPT_TTL_SECONDS", raising=False)
    assert default_receipt_ttl_seconds("production") == 7_776_000
    assert default_receipt_ttl_seconds("demo") == 86_400

    monkeypatch.setenv("EKYC_PROVIDER_URL", "https://ekyc.example.invalid")
    monkeypatch.setenv("EKYC_API_KEY", "test-ekyc-key")
    monkeypatch.setenv("EKYC_WEBHOOK_SECRET", "webhook-secret-123")

    class _Resp:
        def __init__(self, payload):
            self._payload = json.dumps(payload).encode()

        def read(self):
            return self._payload

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    monkeypatch.setattr(
        identity_provider,
        "urlopen",
        lambda req, timeout=8: _Resp({"session_id": "sess-1", "launch_url": "https://ekyc.example.invalid/run/sess-1", "expires_in": 600}),
    )

    create_admin(engine, password)
    admin_h = login_headers(client, "admin@demo.lenden.invalid", password)

    reg1 = register_account(client, email="prod1@example.com", phone="01720000001", trade_license_no="TL-PROD-1001")
    assert reg1.status_code == 201
    biz1_id = reg1.json()["id"]
    h1 = login_headers(client, "prod1@example.com", "StrongPassword123!")

    sess = client.post("/verification/identity/session", headers=h1)
    assert sess.status_code == 201, sess.text
    assert sess.json()["launch_url"].startswith("https://ekyc.example.invalid/")

    cb_payload = json.dumps({
        "applicant_ref": str(biz1_id),
        "outcome": "success",
        "reference": "ekyc-ref-1001",
        "session_id": "sess-1",
        "checks": {"liveness": True, "trusted_nid_portrait_match": True},
        "subject_token": "NID-1990123456789",
        "reason": "Liveness and portrait verified",
    }).encode()
    sig = "sha256=" + _hmac.new(b"webhook-secret-123", cb_payload, hashlib.sha256).hexdigest()
    assert client.post("/verification/identity/callback", content=cb_payload, headers={"X-EKYC-Signature": "bad"}).status_code == 401
    def signed_callback(changes):
        raw = json.dumps({**json.loads(cb_payload), **changes}).encode()
        signature = _hmac.new(b"webhook-secret-123", raw, hashlib.sha256).hexdigest()
        return client.post("/verification/identity/callback", content=raw, headers={"X-EKYC-Signature": signature})

    for evidence in ({}, {"liveness": False, "trusted_nid_portrait_match": True},
                     {"liveness": True, "trusted_nid_portrait_match": False},
                     {"liveness": "true", "trusted_nid_portrait_match": True}):
        assert signed_callback({"checks": evidence}).status_code == 422
    assert signed_callback({"session_id": "unrelated-session"}).status_code == 409
    with Session(engine) as db, db.begin():
        from datetime import datetime, timedelta, timezone
        db.get(Business, biz1_id).ekyc_expires_at = datetime.now(timezone.utc) - timedelta(seconds=1)
    assert signed_callback({}).status_code == 409
    assert client.post("/verification/identity/session", headers=h1).status_code == 201
    for outcome in ("face_mismatch", "provider_unavailable"):
        assert signed_callback({"outcome": outcome, "reference": outcome}).status_code == 200
        assert client.get("/verification/status", headers=h1).json()["identity_passed"] is False
        assert client.post("/verification/identity/session", headers=h1).status_code == 201
    cb = client.post("/verification/identity/callback", content=cb_payload, headers={"X-EKYC-Signature": sig})
    assert cb.status_code == 200, cb.text
    assert signed_callback({}).status_code == 200
    assert cb.json()["reason"] == "Liveness and portrait verified"

    with Session(engine) as db:
        b1 = db.get(Business, biz1_id)
        assert b1.identity_passed is True
        assert b1.nid_subject_hash is not None
        assert "1990123456789" not in b1.nid_subject_hash

    # Second account using the same NID token must route to needs_review even with a different licence
    reg2 = register_account(client, email="prod2@example.com", phone="01720000002", trade_license_no="TL-PROD-1002")
    biz2_id = reg2.json()["id"]
    h2 = login_headers(client, "prod2@example.com", "StrongPassword123!")
    assert client.post("/verification/identity/session", headers=h2).status_code == 201
    cb2_payload = json.dumps({
        "applicant_ref": str(biz2_id),
        "outcome": "success",
        "reference": "ekyc-ref-1002",
        "session_id": "sess-1",
        "checks": {"liveness": True, "trusted_nid_portrait_match": True},
        "subject_token": "NID-1990123456789",
    }).encode()
    sig2 = _hmac.new(b"webhook-secret-123", cb2_payload, hashlib.sha256).hexdigest()
    assert client.post("/verification/identity/callback", content=cb2_payload, headers={"X-EKYC-Signature": sig2}).status_code == 200

    # Mark phone verified + upload doc + mock OCR & issuer match to verify repeat NID still triggers needs_review
    with Session(engine) as db, db.begin():
        b2 = db.get(Business, biz2_id)
        b2.phone_verified = True
    from app.services import verification as ver_svc
    from app.services.licence import LicenceOcrResult
    from app.services.adapters.issuer_lookup import IssuerRecord

    monkeypatch.setattr(ver_svc, "analyze_licence_bytes", lambda *a: LicenceOcrResult("submitted_number_found", {"licence_no": "TL-PROD-1002"}))
    class _ConfirmedIssuer:
        def lookup(self, tl, area):
            return IssuerRecord(True, "DNCC API", "Active")
    monkeypatch.setattr(ver_svc, "get_licence_issuer_adapter", lambda: _ConfirmedIssuer())

    assert upload_doc(client, h2, doc_type="trade_license").status_code == 201
    sub2 = client.post("/verification/submit", headers=h2)
    assert sub2.status_code == 200
    assert sub2.json()["verification_status"] == "needs_review"
    assert any("identity matches another" in r.lower() for r in sub2.json()["reasons"])
    assert client.get(f"/admin/verification/{biz2_id}", headers=admin_h).json()["nid_repeat_matches"] == 1


def test_persistent_mismatch_assistance_blocks_approval_until_passed(demo):
    client, engine, password = demo
    create_admin(engine, password)
    admin_h = login_headers(client, "admin@demo.lenden.invalid", password)

    reg = register_account(client, email="mismatch@example.com", phone="01730000001")
    biz_id = reg.json()["id"]
    h = login_headers(client, "mismatch@example.com", "StrongPassword123!")

    # Fewer than 3 mismatches -> cannot request assistance yet
    assert client.post("/verification/identity/demo/face_mismatch", headers=h).status_code == 201
    assert client.post("/verification/identity/assistance", headers=h).status_code == 409

    for _ in range(2):
        assert client.post("/verification/identity/demo/face_mismatch", headers=h).status_code == 201
    status = client.get("/verification/status", headers=h).json()
    assert status["can_request_assistance"] is True
    assert status["identity_mismatch_count"] == 3

    assist = client.post("/verification/identity/assistance", headers=h)
    assert assist.status_code == 200
    assert assist.json()["verification_status"] == "needs_review"
    assert assist.json()["assistance_requested"] is True

    # Appears in admin queue, but admin cannot approve without live identity pass
    detail = client.get(f"/admin/verification/{biz_id}", headers=admin_h).json()
    assert detail["assistance_requested"] is True
    assert len(detail["receipts"]) == 3
    assert client.post(
        f"/admin/verification/{biz_id}/decision", headers=admin_h, json={"decision": "approve"},
    ).status_code == 409

    for invalid in (None, dict(SCAN, samples=1), dict(SCAN, duration_ms=9000),
                    dict(SCAN, minimum=0.43), dict(SCAN, median=0.59)):
        assert client.post("/verification/identity/demo/success", headers=h, json=invalid).status_code == 422
    assert client.post("/verification/identity/demo/success", headers=h, json=SCAN).status_code == 201
    resumed = client.get("/verification/status", headers=h).json()
    assert resumed["verification_status"] == "pending" and not resumed["verified"]


def test_production_issuer_match_still_requires_admin(demo, monkeypatch):
    from urllib.error import URLError
    from app.services.adapters import sms_gateway
    from app.services import verification as ver_svc
    from app.services.licence import LicenceOcrResult
    from app.services.adapters.issuer_lookup import IssuerRecord

    client, engine, password = demo
    monkeypatch.setenv("LENDEN_ENV", "production")
    assert register_account(client, email="sms@example.com", phone="01730000002", trade_license_no="TL-ISSUER-1").status_code == 201
    h = login_headers(client, "sms@example.com", "StrongPassword123!")

    # Unconfigured production SMS gateway -> 503 without burning OTP cooldown
    assert client.post("/verification/phone/send-otp", headers=h).status_code == 503

    monkeypatch.setenv("SMS_PROVIDER", "bd_http")
    monkeypatch.setenv("SMS_PROVIDER_URL", "https://sms.example.invalid/send")
    monkeypatch.setenv("SMS_API_KEY", "sms-key")

    def fail_urlopen(*args, **kwargs):
        raise URLError("timeout")

    monkeypatch.setattr(sms_gateway, "urlopen", fail_urlopen)
    assert client.post("/verification/phone/send-otp", headers=h).status_code == 503

    sent_messages = []

    class _OkResp:
        status = 200
        def __enter__(self): return self
        def __exit__(self, *a): return False

    def capture_urlopen(req, timeout=8):
        sent_messages.append(req.data.decode("utf-8"))
        return _OkResp()

    monkeypatch.setattr(sms_gateway, "urlopen", capture_urlopen)
    sent = client.post("/verification/phone/send-otp", headers=h)
    assert sent.status_code == 200
    assert sent.json()["dev_code"] is None
    assert len(sent_messages) == 1

    # Extract 6-digit code from mocked gateway payload to verify phone
    import re as _re
    otp_code = _re.search(r"\b(\d{6})\b", sent_messages[0]).group(1)
    assert client.post("/verification/phone/verify-otp", headers=h, json={"code": otp_code}).status_code == 200

    # Mark identity passed + upload OCR-confirmed doc + confirmed issuer -> production auto-approval
    with Session(engine) as db, db.begin():
        b = db.scalar(select(Business).where(Business.email == "sms@example.com"))
        b.identity_passed = True

    monkeypatch.setattr(ver_svc, "analyze_licence_bytes", lambda *a: LicenceOcrResult("submitted_number_found", {"licence_no": "TL-ISSUER-1", "expired": False}))
    class _Issuer:
        def lookup(self, tl, area):
            return IssuerRecord(True, "DSCC Portal", "Active licence verified")
    monkeypatch.setattr(ver_svc, "get_licence_issuer_adapter", lambda: _Issuer())

    assert upload_doc(client, h, doc_type="trade_license").status_code == 201
    sub = client.post("/verification/submit", headers=h)
    assert sub.status_code == 200
    assert sub.json()["verification_status"] == "needs_review"


def test_ocr_field_parser_and_s3_storage_adapter(monkeypatch):
    from app.services.licence import parse_licence_fields
    from app.services.adapters import storage

    sample = (
        "Dhaka North City Corporation\n"
        "Trade License No: TL-2026-৭৮৯০\n"
        "Business Name: Rahman Traders\n"
        "Proprietor: Abdur Rahman\n"
        "Valid Until: 2020-01-01\n"
    )
    parsed = parse_licence_fields(sample, "TL-2026-7890")
    assert parsed.status == "submitted_number_found"
    assert parsed.fields["business_name"] == "Rahman Traders"
    assert parsed.fields["owner_name"] == "Abdur Rahman"
    assert parsed.fields["expired"] is True

    ops = []
    class _MockResp:
        def __init__(self, data=b""): self._data = data
        def read(self): return self._data
        def __enter__(self): return self
        def __exit__(self, *a): return False

    def fake_urlopen(req, timeout=15):
        ops.append((req.get_method(), req.full_url, dict(req.headers)))
        return _MockResp(b"%PDF-1.4")

    monkeypatch.setattr(storage, "urlopen", fake_urlopen)
    s3 = storage.S3DocumentStorage("https://s3.example.invalid", "lenden-docs", "AKIA", "SECRET", "ap-south-1")
    s3.put("1/abc.pdf", b"%PDF-1.4", "application/pdf")
    assert s3.read("1/abc.pdf") == b"%PDF-1.4"
    s3.delete("1/abc.pdf")
    assert [m for m, _, _ in ops] == ["PUT", "GET", "DELETE"]
    assert "AWS4-HMAC-SHA256" in ops[0][2]["Authorization"]


def test_profile_edit_multi_correction_renewal_invite_and_rejected_blocks(demo, monkeypatch):
    from test_workflows import login, product
    client, engine, password = demo
    create_admin(engine, password)
    admin_h = login_headers(client, "admin@demo.lenden.invalid", password)
    owner_h = login(demo, "retailer-a")

    with Session(engine) as db, db.begin():
        owner = db.scalar(select(Business).where(Business.email == "retailer-a@demo.lenden.invalid"))
        owner.phone = "+8801711112222"
        owner.phone_verified = True
        owner.trade_license_no = "TL-OWNER-1"

    # Invite code registration + proprietor SMS confirmation OTP
    invite = client.post("/verification/staff/invite", headers=owner_h).json()["invite_code"]
    staff_reg = register_account(
        client,
        email="invited.staff@example.com",
        phone="01740000001",
        trade_license_no="TL-OWNER-1",
        invite_code=invite,
    )
    assert staff_reg.status_code == 201, staff_reg.text
    assert register_account(client, invite_code=invite, trade_license_no="TL-OWNER-1").status_code == 422
    assert register_account(client, represents_id=1).status_code == 422
    assert register_account(client, represents_phone="01711112222", invite_code=invite).status_code == 422
    assert register_account(client, represents_phone="01711112222", trade_license_no="WRONG").status_code == 422
    linked = register_account(client, represents_phone="01711112222", trade_license_no="TL-OWNER-1",
                              email="linked@example.com", phone="01755558888")
    assert linked.status_code == 201
    staff_id = staff_reg.json()["id"]
    staff_h = login_headers(client, "invited.staff@example.com", "StrongPassword123!")

    # Representative must upload authorization (not trade_license)
    verify_phone(client, staff_h)
    assert client.post("/verification/submit", headers=staff_h).status_code == 409
    assert upload_doc(client, staff_h, doc_type="authorization", filename="auth.pdf").status_code == 201

    sent_confirm = client.post(f"/verification/staff/{staff_id}/send-confirmation", headers=staff_h)
    assert sent_confirm.status_code == 200
    assert client.post(
        f"/verification/staff/{staff_id}/confirm-otp",
        headers=staff_h,
        json={"code": sent_confirm.json()["dev_code"]},
    ).status_code == 200
    assert client.post("/verification/submit", headers=staff_h).json()["verification_status"] == "needs_review"
    assert client.post(
        f"/admin/verification/{staff_id}/decision", headers=admin_h, json={"decision": "approve"},
    ).status_code == 200

    # Post-approval proprietor routine + regulated renewal keeps shop active
    upd = client.patch(
        "/verification/business-identity",
        headers=owner_h,
        json={"address": "44 New Elephant Road", "trade_license_no": "TL-OWNER-2"},
    )
    assert upd.status_code == 200
    assert upd.json()["verified"] is True
    assert upd.json()["pending_identity_update"]["trade_license_no"] == "TL-OWNER-2"
    assert client.post(
        f"/admin/verification/{upd.json()['id']}/identity-update/decision", headers=admin_h,
        json={"decision":"approve", "issuer_method":"Registry", "issuer_result":"Confirmed"}
    ).status_code == 409
    assert client.post("/verification/business-identity/documents", headers=owner_h,
                       data={"doc_type":"trade_license"},
                       files={"file":("renewal.pdf",VALID_PDF,"application/pdf")}).status_code == 201
    assert client.post(
        f"/admin/verification/{upd.json()['id']}/identity-update/decision",
        headers=admin_h,
        json={"decision": "approve", "issuer_method":"Registry", "issuer_result":"Renewal confirmed"},
    ).status_code == 200

    # Pending profile edit preserves identity_passed, resets phone_verified on phone change, and clears multi-item corrections
    assert register_account(client, email="editme@example.com", phone="01740000002", trade_license_no="BAD").status_code == 201
    edit_h = login_headers(client, "editme@example.com", "StrongPassword123!")
    verify_phone(client, edit_h)
    assert upload_doc(client, edit_h, doc_type="trade_license").status_code == 201
    assert client.post("/verification/submit", headers=edit_h).json()["verification_status"] == "needs_review"
    edit_id = client.get("/verification/status", headers=edit_h).json()["id"]

    assert client.post(
        f"/admin/verification/{edit_id}/decision",
        headers=admin_h,
        json={
            "decision": "correct",
            "reason": "Fix licence number and upload clearer scan",
            "correction_items": [
                {"target": "field:trade_license_no", "reason": "Wrong format"},
                {"target": "trade_license", "reason": "Blurry scan"},
            ],
        },
    ).status_code == 200
    patched = client.patch("/verification/profile", headers=edit_h, json={"trade_license_no": "TL-2026-FIXED", "phone": "01740000099"})
    assert patched.status_code == 200
    assert patched.json()["identity_passed"] is True
    assert patched.json()["phone_verified"] is False
    from datetime import datetime, timedelta, timezone
    from sqlalchemy import update
    from app.models.verification import PhoneOtp
    with Session(engine) as db, db.begin():
        db.execute(update(PhoneOtp).where(PhoneOtp.business_id == edit_id).values(created_at=datetime.now(timezone.utc) - timedelta(minutes=2)))
    verify_phone(client, edit_h, demo_identity=False)
    assert upload_doc(client, edit_h, doc_type="trade_license").status_code == 201
    assert len(client.get("/verification/documents", headers=edit_h).json()) == 1  # old doc superseded
    assert client.post("/verification/submit", headers=edit_h).json()["verification_status"] == "needs_review"
    assert admin_verifies(demo, edit_h).status_code == 200

    # Rejected account cannot browse catalogue, permanent reject blocks resubmission
    assert register_account(client, email="rej@example.com", phone="01740000003", trade_license_no="BAD").status_code == 201
    rej_h = login_headers(client, "rej@example.com", "StrongPassword123!")
    verify_phone(client, rej_h)
    assert upload_doc(client, rej_h, doc_type="trade_license").status_code == 201
    assert client.post("/verification/submit", headers=rej_h).json()["verification_status"] == "needs_review"
    rej_id = client.get("/verification/status", headers=rej_h).json()["id"]
    assert client.post(
        f"/admin/verification/{rej_id}/decision",
        headers=admin_h,
        json={"decision": "reject", "permanent": True, "reason": "Fraudulent application"},
    ).status_code == 200
    assert client.get("/catalogue/products", headers=rej_h).status_code == 403
    assert client.post("/verification/submit", headers=rej_h).status_code == 403


def test_supplier_rep_without_pricing_blocked_from_financial_return_approvals(demo):
    from uuid import uuid4
    from test_workflows import fulfil, login, product

    client, engine, password = demo
    create_admin(engine, password)
    admin_h = login_headers(client, "admin@demo.lenden.invalid", password)
    sup_owner = login(demo, "supplier-a")
    buyer = login(demo, "retailer-a")

    with Session(engine) as db, db.begin():
        org = db.scalar(select(Business).where(Business.email == "supplier-a@demo.lenden.invalid"))
        org.trade_license_no = "TL-SUP-RET"
        owner_id = org.id

    rep_reg = register_account(
        client,
        account_type="supplier",
        email="sup.rep.ret@example.com",
        phone="01750000001",
        tin="323456789012",
        trade_license_no="TL-SUP-RET",
        invite_code=client.post("/verification/staff/invite", headers=sup_owner).json()["invite_code"],
    )
    assert rep_reg.status_code == 201
    rep_id = rep_reg.json()["id"]
    rep_h = login_headers(client, "sup.rep.ret@example.com", "StrongPassword123!")
    verify_phone(client, rep_h)
    assert upload_doc(client, rep_h, doc_type="authorization").status_code == 201
    assert client.post("/verification/submit", headers=rep_h).json()["verification_status"] == "needs_review"
    assert client.put(f"/verification/staff/{rep_id}?active=true&allow_pricing=false", headers=sup_owner).status_code == 200
    assert client.post(f"/admin/verification/{rep_id}/decision", headers=admin_h, json={"decision": "approve"}).status_code == 200

    # Create, fulfil, deliver, receive, and request a refund return
    lime = product(demo, "DEMO-LIME")
    order = client.post(
        "/retailer/orders",
        headers=buyer,
        json={"request_id": str(uuid4()), "items": [{"product_id": lime.id, "quantity": 2}]},
    ).json()[0]
    order = fulfil(demo, rep_h, order, 2).json()
    plan = client.post(
        "/supplier/delivery-plans",
        headers=rep_h,
        json={
            "driver_id": 1,
            "delivery_date": order["expected_delivery"],
            "area": "Dhaka",
            "capacity_packs": 2,
            "stops": [{"order_id": order["id"], "latitude": 23.79, "longitude": 90.4}],
        },
    ).json()
    from test_workflows import driver_login
    drv = driver_login(demo)
    line = order["items"][0]["id"]
    client.put(f"/driver/orders/{order['id']}/delivery/status", headers=drv, json={"stage": "on_route"})
    client.put(f"/driver/orders/{order['id']}/delivery/status", headers=drv, json={"stage": "arrived"})
    client.put(
        f"/driver/orders/{order['id']}/delivery/proof",
        headers=drv,
        json={"otp": client.post(f"/retailer/orders/{order['id']}/delivery/otp", headers=buyer).json()["code"], "recipient": "Shop Owner", "quantities": [{"line_id": line, "product_id": lime.id, "units": 24}]},
    )
    receipt = client.post(f"/retailer/order-lines/{line}/receipt", headers=buyer, json={"product_id": lime.id, "units": 24}).json()
    ret = client.post(
        "/retailer/returns",
        headers=buyer,
        json={"request_id": str(uuid4()), "receipt_id": receipt["receipt_id"], "quantity": 1, "reason": "Damaged seal", "remedy": "refund"},
    ).json()

    # Non-pricing supplier rep is blocked from approving refund, allowed after pricing grant
    assert client.post(
        f"/supplier/returns/{ret['id']}/decision",
        headers=rep_h,
        json={"decision": "approve", "reason": "Verified"},
    ).status_code == 403
    assert client.put(f"/verification/staff/{rep_id}?active=true&allow_pricing=true", headers=sup_owner).status_code == 200
    assert client.post(
        f"/supplier/returns/{ret['id']}/decision",
        headers=rep_h,
        json={"decision": "approve", "reason": "Verified"},
    ).status_code == 200



@pytest.mark.parametrize("role", ["supplier", "retailer"])
def test_registration_location_by_role(demo, role):
    client, engine, _ = demo
    data = registration_payload(account_type=role, tin="123456789012", location={"latitude": 23.789123, "longitude": 90.409123})
    for invalid in ({"latitude": 23}, {"latitude": 91, "longitude": 90}, {"latitude": 23, "longitude": -181}):
        assert client.post("/auth/register", json=dict(data, location=invalid)).status_code == 422
    assert client.post("/auth/register", json=dict(data, invite_code="STAFF")).status_code == 422
    response = client.post("/auth/register", json=data)
    if role=="supplier":
        assert response.status_code==422
        return
    assert response.status_code == 201, response.text
    with Session(engine) as db:
        shop = db.get(Business, response.json()["id"])
        entrance = shop.entrance_lat, shop.entrance_lng
        depot = shop.depot_lat, shop.depot_lng
        assert (entrance if role == "retailer" else depot) == pytest.approx((23.789123, 90.409123))
        assert (depot if role == "retailer" else entrance) == (None, None)
        assert not shop.verified


def test_location_search_scoped_and_cached(demo, monkeypatch):
    from io import BytesIO
    from app.services import places
    calls = []

    def lookup(request, timeout):
        calls.append(request.full_url)
        return BytesIO(b'[{"display_name":"Gulshan","lat":"23.79","lon":"90.41"}]')

    monkeypatch.setattr(places, "urlopen", lookup)
    monkeypatch.setattr(places, "_next_lookup", 0)
    places._lookup.cache_clear()
    for query in ("Gulshan", " gulshan "):
        assert demo[0].get("/locations/search", params={"q": query}).json() == [
            {"label": "Gulshan", "latitude": 23.79, "longitude": 90.41}]
    assert len(calls) == 1 and "countrycodes=bd" in calls[0]
    places._lookup.cache_clear()


def test_admin_login_is_separate(demo):
    client, engine, password = demo
    create_admin(engine, password)
    for alias, allowed, denied in [("admin", "/auth/admin/login", "/auth/login"),
                                   ("retailer-a", "/auth/login", "/auth/admin/login")]:
        data = {"email": alias+"@demo.lenden.invalid", "password": password}
        assert client.post(denied, json=data).status_code == 401
        assert client.post(allowed, json=data).json()["access_token"]

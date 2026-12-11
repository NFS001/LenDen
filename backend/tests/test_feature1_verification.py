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
    response = client.post("/auth/login", json={"email": email, "password": password})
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


def upload_doc(client, headers, doc_type="trade_license", filename="license.pdf",
               content=VALID_PDF, content_type="application/pdf"):
    return client.post(
        "/verification/documents",
        headers=headers,
        data={"doc_type": doc_type},
        files={"file": (filename, content, content_type)},
    )


def verify_phone(client, headers, *, demo_identity=True):
    sent = client.post("/verification/phone/send-otp", headers=headers)
    assert sent.status_code == 200, sent.text
    code = sent.json()["dev_code"]
    assert code is not None
    verified = client.post("/verification/phone/verify-otp", headers=headers, json={"code": code})
    assert verified.status_code == 200, verified.text
    assert verified.json()["phone_verified"] is True
    if demo_identity:
        assert client.post("/verification/identity/demo/success", headers=headers).status_code == 201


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
    assert submitted.json()["verification_status"] == "approved"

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
    assert missing_docs.status_code == 409
    assert missing_docs.json()["detail"]["missing"] == ["trade_license"]


def test_happy_path_auto_approval_and_role_probe(demo, retailer_only_route):
    client, engine, password = demo
    assert register_account(client, trade_license_no="TL-2026-12345").status_code == 201
    headers = login_headers(client, "fresh.mart@example.com", "StrongPassword123!")

    verify_phone(client, headers)
    assert upload_doc(client, headers, doc_type="trade_license").status_code == 201

    submit_resp = client.post("/verification/submit", headers=headers)
    assert submit_resp.status_code == 200, submit_resp.text
    assert submit_resp.json() == {"verification_status": "approved", "reasons": []}

    status_resp = client.get("/verification/status", headers=headers)
    assert status_resp.status_code == 200
    assert status_resp.json()["verified"] is True

    assert client.get(retailer_only_route, headers=headers).status_code == 200

    with Session(engine) as db:
        business = db.scalar(select(Business).where(Business.email == "fresh.mart@example.com"))
        reviews = list(db.scalars(select(VerificationReview).where(VerificationReview.business_id == business.id)))
        assert len(reviews) == 1
        assert reviews[0].automatic is True
        assert reviews[0].decision == "approved"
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
    assert client.post("/verification/submit", headers=h_orig).json()["verification_status"] == "approved"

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
        json={"decision": "approve"},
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

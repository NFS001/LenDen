"""Provider-agnostic e-KYC adapter for live camera NID verification."""

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import json
import os
from typing import Protocol
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from fastapi import HTTPException

from app.core.auth import token_secret

ALLOWED_OUTCOMES = frozenset({"success", "face_mismatch", "provider_unavailable"})


def hash_nid_subject(raw_subject: str) -> str:
    """Return a keyed HMAC-SHA256 digest so raw NID identifiers are never persisted."""
    return hmac.new(
        token_secret().encode(),
        f"nid-subject:{raw_subject.strip()}".encode(),
        hashlib.sha256,
    ).hexdigest()


@dataclass(frozen=True)
class IdentitySession:
    session_id: str
    provider: str
    launch_url: str
    expires_at: datetime


@dataclass(frozen=True)
class IdentityCallbackResult:
    business_id: int
    session_id: str
    outcome: str
    reference: str
    subject_hash: str | None
    reason: str | None


class IdentityProvider(Protocol):
    def create_session(self, business_id: int, callback_url: str) -> IdentitySession: ...

    def verify_callback(self, raw_body: bytes, signature: str | None) -> IdentityCallbackResult: ...


class HttpIdentityProvider:
    """HTTP + HMAC-signed webhook adapter for hosted/Web-SDK e-KYC providers."""

    def __init__(
        self,
        base_url: str,
        api_key: str,
        webhook_secret: str,
        provider_name: str = "ekyc",
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.webhook_secret = webhook_secret
        self.provider_name = provider_name

    def create_session(self, business_id: int, callback_url: str) -> IdentitySession:
        if not self.base_url or not self.api_key:
            raise HTTPException(
                503,
                "Identity verification service is unavailable. Resume registration later.",
            )
        payload = json.dumps(
            {"applicant_ref": str(business_id), "callback_url": callback_url,
             "required_checks": ["liveness", "trusted_nid_portrait_match"]}
        ).encode()
        req = Request(
            f"{self.base_url}/sessions",
            data=payload,
            headers={
                "Authorization": f"Bearer {self.api_key}",
                "Content-Type": "application/json",
            },
            method="POST",
        )
        try:
            with urlopen(req, timeout=8) as resp:
                body = json.loads(resp.read().decode("utf-8"))
        except (OSError, URLError, HTTPError, ValueError):
            raise HTTPException(
                503,
                "Identity verification service is unavailable. Resume registration later.",
            ) from None

        if not isinstance(body, dict):
            raise HTTPException(503, "Identity provider returned an invalid session.")
        session_id = str(body.get("session_id") or "").strip()
        launch_url = str(body.get("launch_url") or "").strip()
        if not session_id or len(session_id) > 200 or not launch_url:
            raise HTTPException(503, "Identity provider returned an incomplete session.")
        try:
            ttl = int(body.get("expires_in", 900))
            if ttl <= 0:
                raise ValueError
            expires_at = datetime.now(timezone.utc) + timedelta(seconds=ttl)
        except (TypeError, ValueError, OverflowError):
            raise HTTPException(503, "Identity provider returned an invalid session lifetime.") from None
        return IdentitySession(
            session_id=session_id,
            provider=self.provider_name,
            launch_url=launch_url,
            expires_at=expires_at,
        )

    def verify_callback(self, raw_body: bytes, signature: str | None) -> IdentityCallbackResult:
        if not self.webhook_secret:
            raise HTTPException(503, "Identity webhook verification is not configured.")
        if not signature:
            raise HTTPException(401, "Missing identity callback signature.")
        supplied = signature.strip()
        if supplied.lower().startswith("sha256="):
            supplied = supplied[7:]
        expected = hmac.new(self.webhook_secret.encode(), raw_body, hashlib.sha256).hexdigest()
        if not hmac.compare_digest(expected, supplied.lower()):
            raise HTTPException(401, "Invalid identity callback signature.")

        try:
            data = json.loads(raw_body.decode("utf-8"))
            business_id = int(data["applicant_ref"])
            session_id = data["session_id"]
            outcome = str(data["outcome"])
            reference = str(data["reference"]).strip()
        except (ValueError, KeyError, TypeError):
            raise HTTPException(422, "Malformed identity callback payload.") from None

        if business_id <= 0 or outcome not in ALLOWED_OUTCOMES or not reference or len(reference) > 40 or not isinstance(session_id, str) or not session_id:
            raise HTTPException(422, "Invalid identity callback outcome or reference.")

        raw_subject = data.get("subject_token")
        subject_hash = None
        if outcome == "success":
            checks = data.get("checks")
            if not isinstance(checks, dict) or not all(
                checks.get(check) is True for check in ("liveness", "trusted_nid_portrait_match")
            ):
                raise HTTPException(422, "Success requires confirmed liveness and a trusted NID portrait match.")
            if not isinstance(raw_subject, str) or not raw_subject.strip():
                raise HTTPException(422, "Successful e-KYC callback requires subject_token.")
            subject_hash = hash_nid_subject(raw_subject)

        reason = data.get("reason")
        if reason is not None:
            reason = str(reason).strip()[:255] or None
        return IdentityCallbackResult(
            business_id=business_id,
            session_id=session_id,
            outcome=outcome,
            reference=reference[:40],
            subject_hash=subject_hash,
            reason=reason,
        )


def get_identity_provider() -> IdentityProvider:
    return HttpIdentityProvider(
        base_url=os.environ.get("EKYC_PROVIDER_URL", ""),
        api_key=os.environ.get("EKYC_API_KEY", ""),
        webhook_secret=os.environ.get("EKYC_WEBHOOK_SECRET", ""),
        provider_name=os.environ.get("EKYC_PROVIDER_NAME", "ekyc"),
    )

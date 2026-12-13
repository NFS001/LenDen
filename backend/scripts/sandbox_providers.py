"""Local sandbox e-KYC failure scenarios, Bangladesh SMS inbox, and issuer lookup server.

Intended strictly for local end-to-end testing of LenDen in LENDEN_ENV=production.
"""

from datetime import datetime, timezone
import hashlib
import hmac
import html
import json
import os
from uuid import uuid4
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from fastapi import FastAPI, Header, HTTPException
from fastapi.responses import HTMLResponse
from pydantic import BaseModel
import uvicorn

app = FastAPI(title="LenDen Local Sandbox Providers")

EKYC_API_KEY = os.environ.get("EKYC_API_KEY", "sandbox-ekyc-key")
EKYC_WEBHOOK_SECRET = os.environ.get("EKYC_WEBHOOK_SECRET", "sandbox-webhook-secret")
SMS_API_KEY = os.environ.get("SMS_API_KEY", "sandbox-sms-key")
PUBLIC_ORIGIN = os.environ.get("SANDBOX_PUBLIC_URL", "http://127.0.0.1:8030").rstrip("/")

SESSIONS: dict[str, dict] = {}
SMS_INBOX: list[dict] = []


class SessionCreate(BaseModel):
    applicant_ref: str
    callback_url: str


class EkycSubmit(BaseModel):
    outcome: str
    reason: str | None = None


class SmsSend(BaseModel):
    to: str | None = None
    msisdn: str | None = None
    message: str | None = None
    sms: str | None = None


@app.post("/ekyc/sessions")
def create_ekyc_session(data: SessionCreate, authorization: str | None = Header(default=None)):
    if authorization != f"Bearer {EKYC_API_KEY}":
        raise HTTPException(401, "Invalid e-KYC API key.")
    sid = uuid4().hex
    SESSIONS[sid] = {
        "session_id": sid,
        "applicant_ref": data.applicant_ref,
        "callback_url": data.callback_url,
        "created_at": datetime.now(timezone.utc).isoformat(),
        "completed": False,
    }
    return {
        "session_id": sid,
        "launch_url": f"{PUBLIC_ORIGIN}/ekyc/run/{sid}",
        "expires_in": 900,
    }


@app.get("/ekyc/run/{session_id}", response_class=HTMLResponse)
def render_ekyc_page(session_id: str):
    session = SESSIONS.get(session_id)
    if session is None:
        raise HTTPException(404, "Session not found.")
    return f"""<!doctype html><html lang="en"><meta charset="utf-8">
    <title>LenDen identity provider sandbox</title>
    <main><h1>Demo identity provider</h1>
    <p>This sandbox cannot access official NID portraits or confirm liveness.
    For a local photo comparison, open Business verification in the LenDen demo.
    Production verification requires a connected identity provider.</p>
    <button data-outcome="face_mismatch">Simulate mismatch</button>
    <button data-outcome="provider_unavailable">Simulate outage</button>
    <p role="status"></p></main><script>
    document.querySelectorAll('button').forEach(button => button.onclick = async () => {{
      const response = await fetch('/ekyc/run/{session_id}/complete', {{
        method:'POST', headers:{{'Content-Type':'application/json'}},
        body:JSON.stringify({{outcome:button.dataset.outcome}})
      }});
      document.querySelector('[role=status]').textContent = response.ok ? 'Demo result sent.' : 'Could not send result.';
    }});
    </script></html>"""


@app.post("/ekyc/run/{session_id}/complete")
def complete_ekyc_session(session_id: str, data: EkycSubmit):
    session = SESSIONS.get(session_id)
    if session is None:
        raise HTTPException(404, "Session not found.")
    if data.outcome not in {"face_mismatch", "provider_unavailable"}:
        raise HTTPException(422, "Invalid outcome.")

    payload: dict = {
        "applicant_ref": session["applicant_ref"],
        "session_id": session_id,
        "outcome": data.outcome,
        "reference": f"ekyc-{uuid4().hex[:24]}",
        "reason": data.reason,
    }
    raw = json.dumps(payload).encode("utf-8")
    sig = "sha256=" + hmac.new(EKYC_WEBHOOK_SECRET.encode(), raw, hashlib.sha256).hexdigest()
    req = Request(
        session["callback_url"],
        data=raw,
        headers={"Content-Type": "application/json", "X-EKYC-Signature": sig},
        method="POST",
    )
    try:
        with urlopen(req, timeout=8) as resp:
            session["completed"] = True
            return {"status": resp.status, "outcome": data.outcome, "reference": payload["reference"]}
    except HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")
        raise HTTPException(exc.code, detail) from None
    except (OSError, URLError) as exc:
        raise HTTPException(502, f"Could not deliver callback to LenDen: {exc}") from None


@app.post("/sms/send")
def send_sms_sandbox(data: SmsSend, authorization: str | None = Header(default=None)):
    if authorization != f"Bearer {SMS_API_KEY}":
        raise HTTPException(401, "Invalid SMS API key.")
    to = data.to or data.msisdn or ""
    msg = data.message or data.sms or ""
    SMS_INBOX.insert(
        0,
        {
            "to": to,
            "message": msg,
            "received_at": datetime.now(timezone.utc).strftime("%H:%M:%S UTC"),
        },
    )
    del SMS_INBOX[50:]
    return {"status": "accepted"}


@app.get("/sms/inbox.json")
def sms_inbox_json():
    return SMS_INBOX


@app.get("/sms/inbox", response_class=HTMLResponse)
def sms_inbox_html():
    rows = "".join(
        f"<tr><td>{html.escape(m['received_at'])}</td><td><code>{html.escape(m['to'])}</code></td><td>{html.escape(m['message'])}</td></tr>"
        for m in SMS_INBOX
    ) or "<tr><td colspan='3'>No SMS sent yet. Trigger Send Phone OTP in LenDen.</td></tr>"
    return f"""<!doctype html>
<html><head><meta charset="utf-8"><meta http-equiv="refresh" content="3"><title>LenDen Sandbox SMS Inbox</title>
<style>body{{font-family:system-ui,sans-serif;padding:24px;background:#f8fafc}}table{{width:100%;max-width:760px;border-collapse:collapse;background:#fff}}th,td{{padding:10px 12px;border:1px solid #e2e8f0;text-align:left;font-size:14px}}th{{background:#f1f5f9}}</style>
</head><body><h2>Bangladesh SMS Gateway Sandbox Inbox (auto-refreshes every 3s)</h2>
<table><thead><tr><th>Time</th><th>To</th><th>Message</th></tr></thead><tbody>{rows}</tbody></table></body></html>"""


@app.get("/issuer/lookup")
def issuer_lookup(license_no: str, area: str = ""):
    if license_no.strip().upper().startswith("AUTO-"):
        return {
            "supported": True,
            "active": True,
            "issuer_name": "DNCC e-Trade Licence Sandbox",
            "summary": f"Active licence {license_no.strip()} verified in {area or 'Dhaka'}",
        }
    return {"supported": False}


if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=int(os.environ.get("SANDBOX_PORT", "8030")))

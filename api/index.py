"""Deploy the existing FastAPI routes under the frontend's /api prefix."""
import os
import secrets
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))

from fastapi import FastAPI, HTTPException, Request
from starlette.background import BackgroundTask
from app.core.db import get_engine
from app.main import app as backend, sweep_receipts

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)


@app.get("/api/cron/reminders", include_in_schema=False)
def scheduled_reminders(request: Request):
    secret = os.getenv("CRON_SECRET")
    auth = request.headers.get("authorization", "")
    if not secret or not secrets.compare_digest(auth.encode(), f"Bearer {secret}".encode()):
        raise HTTPException(status_code=401)
    sweep_receipts()
    return {"ok": True}


app.mount("/api", backend)


def refresh_reminders():
    # A single shared timestamp prevents simultaneous function instances from
    # launching the same minute's reminder job.
    with get_engine().begin() as conn:
        claimed = conn.exec_driver_sql("""
            INSERT INTO web_maintenance (id, updated) VALUES (1, now())
            ON CONFLICT (id) DO UPDATE SET updated=now()
            WHERE web_maintenance.updated < now() - interval '1 minute'
            RETURNING id
        """).scalar()
    if claimed:
        sweep_receipts()


@app.middleware("http")
async def schedule_reminders(request: Request, call_next):
    response = await call_next(request)
    if request.url.path == "/api/activity" and response.status_code == 200:
        response.background = BackgroundTask(refresh_reminders)
    return response

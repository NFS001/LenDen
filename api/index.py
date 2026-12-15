"""Deploy the existing FastAPI routes under the frontend's /api prefix."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))

from fastapi import FastAPI, Request
from starlette.background import BackgroundTask
from app.core.db import get_engine
from app.main import app as backend, sweep_receipts

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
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

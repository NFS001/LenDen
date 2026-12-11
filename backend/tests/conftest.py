import os
from secrets import token_urlsafe
from uuid import uuid4

from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.orm import Session

from app.core.db import get_session, postgres_url
from app.main import app
from scripts.seed import seed_demo


@pytest.fixture
def demo(monkeypatch):
    value = os.environ.get("LENDEN_TEST_DATABASE_URL")
    if not value:
        pytest.fail("Set LENDEN_TEST_DATABASE_URL to a dedicated local PostgreSQL test database.")
    url = postgres_url(value)
    if (url.host not in {"localhost", "127.0.0.1", "::1"}
            or not (url.database or "").startswith("lenden_test") or url.query):
        pytest.fail("Tests require loopback PostgreSQL, a lenden_test database name, and no URL options.")

    schema = f"lenden_test_{uuid4().hex}"
    admin_engine = create_engine(url)
    engine = create_engine(url, connect_args={"options": f"-c search_path={schema}"})
    password = token_urlsafe(24)
    monkeypatch.setenv("APP_SECRET", token_urlsafe(48))
    monkeypatch.setenv("LENDEN_ENV", "demo")
    monkeypatch.setenv("IDENTITY_RECEIPT_TTL_SECONDS", "3600")

    with admin_engine.begin() as conn:
        conn.execute(text(f'CREATE SCHEMA "{schema}"'))
    try:
        with engine.connect() as conn:
            assert conn.scalar(text("SELECT current_schema()")) == schema
            conn.commit()
            config = Config("alembic.ini")
            config.attributes["connection"] = conn
            command.upgrade(config, "head")
        with Session(engine) as session, session.begin():
            seed_demo(session, password)

        def test_session():
            with Session(engine, expire_on_commit=False) as session:
                yield session

        app.dependency_overrides[get_session] = test_session
        monkeypatch.setattr("app.core.db.get_engine", lambda: engine)
        with TestClient(app) as client:
            yield client, engine, password
    finally:
        app.dependency_overrides.pop(get_session, None)
        engine.dispose()
        with admin_engine.begin() as conn:
            # Only this fixture's newly created, randomly named schema is removed.
            conn.execute(text(f'DROP SCHEMA "{schema}" CASCADE'))
        admin_engine.dispose()

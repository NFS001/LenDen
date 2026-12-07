from functools import lru_cache
import os

from dotenv import load_dotenv
from sqlalchemy import create_engine
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session

load_dotenv(override=False, interpolate=False)


def postgres_url(value: str):
    url = make_url(value)
    if url.drivername not in {"postgres", "postgresql", "postgresql+psycopg"}:
        raise ValueError("LenDen requires a PostgreSQL URL.")
    return url.set(drivername="postgresql+psycopg")


@lru_cache
def get_engine():
    return create_engine(postgres_url(os.environ["DATABASE_URL"]), pool_pre_ping=True)


def get_session():
    with Session(get_engine(), expire_on_commit=False) as session:
        yield session

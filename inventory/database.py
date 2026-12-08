from pathlib import Path

from dotenv import dotenv_values
from sqlalchemy import URL, Engine, create_engine


def create_inventory_engine() -> Engine:
    env_file = Path(__file__).with_name(".env")
    password = dotenv_values(env_file, interpolate=False).get("POSTGRES_PASSWORD")
    if not password:
        raise SystemExit("Set POSTGRES_PASSWORD in inventory/.env before connecting.")

    url = URL.create(
        "postgresql+psycopg",
        username="postgres",
        password=password,
        host="127.0.0.1",
        port=55432,
        database="nafis_inventory_dev",
    )
    return create_engine(url, connect_args={"connect_timeout": 5})

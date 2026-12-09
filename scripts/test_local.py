"""Run tests against a dedicated database on Nafis's local Docker PostgreSQL."""
import os
import sys

from sqlalchemy import create_engine, text

from inventory.database import create_inventory_engine


def main():
    import pytest

    url = create_inventory_engine().url
    admin = create_engine(url.set(database="postgres"), isolation_level="AUTOCOMMIT")
    with admin.connect() as conn:
        if not conn.scalar(text("select 1 from pg_database where datname='lenden_test_nafis'")):
            conn.exec_driver_sql("CREATE DATABASE lenden_test_nafis")
    admin.dispose()
    os.environ["LENDEN_TEST_DATABASE_URL"] = url.set(database="lenden_test_nafis").render_as_string(hide_password=False)
    return pytest.main(sys.argv[1:])


if __name__ == "__main__":
    raise SystemExit(main())

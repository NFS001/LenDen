"""Run tests against a dedicated database on local PostgreSQL."""
import os
import sys

from sqlalchemy import URL, create_engine, text


def main():
    import pytest

    test_url = os.environ.get("LENDEN_TEST_DATABASE_URL")
    if not test_url:
        password = os.environ.get("POSTGRES_PASSWORD", "")
        if not password:
            raise SystemExit("Set LENDEN_TEST_DATABASE_URL or POSTGRES_PASSWORD before running local tests.")
        url = URL.create(
            "postgresql+psycopg",
            username="postgres",
            password=password,
            host="127.0.0.1",
            port=55432,
            database="postgres",
        )
        admin = create_engine(url, isolation_level="AUTOCOMMIT")
        with admin.connect() as conn:
            if not conn.scalar(text("select 1 from pg_database where datname='lenden_test_nafis'")):
                conn.exec_driver_sql("CREATE DATABASE lenden_test_nafis")
        admin.dispose()
        os.environ["LENDEN_TEST_DATABASE_URL"] = url.set(database="lenden_test_nafis").render_as_string(hide_password=False)
    return pytest.main(sys.argv[1:])


if __name__ == "__main__":
    raise SystemExit(main())

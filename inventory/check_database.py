"""Read the active database name from Nafis's local PostgreSQL instance."""

from sqlalchemy import text
from sqlalchemy.exc import OperationalError

from .database import create_inventory_engine


def main() -> None:
    engine = create_inventory_engine()
    try:
        with engine.connect() as connection:
            database = connection.execute(text("SELECT current_database()")).scalar_one()
            print(database)
    except OperationalError:
        raise SystemExit(
            "Could not connect to local PostgreSQL. Check that the inventory container "
            "is running and inventory/.env contains its database password."
        ) from None
    finally:
        engine.dispose()


if __name__ == "__main__":
    main()

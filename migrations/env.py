from alembic import context
from sqlalchemy import inspect

from app.db import get_engine
from app.models import Base
from inventory.models import Base as InventoryBase
from complaints.models import Base as ComplaintBase
import returns.models  # registers return tables
import app.routing_models  # registers delivery planning tables
import app.delivery_models  # registers proof of delivery
import app.verification_models  # noqa: F401  (registers verification tables on Base.metadata)

config = context.config
metadata = [Base.metadata, InventoryBase.metadata, ComplaintBase.metadata]


def migrate(connection):
    caller_transaction = connection.in_transaction()
    schema = inspect(connection)
    if schema.has_table("inventory_alembic_version"):
        raise RuntimeError("Standalone inventory database detected. Use a separate integration database.")
    if schema.has_table("businesses") and not schema.has_table("verification_reviews"):
        raise RuntimeError("Standalone order database detected. Use a separate integration database.")
    # Inspection starts an implicit transaction. Preserve caller-owned ones.
    if not caller_transaction:
        connection.commit()
    context.configure(connection=connection, target_metadata=metadata)
    with context.begin_transaction():
        context.run_migrations()


if context.is_offline_mode():
    context.configure(dialect_name="postgresql", target_metadata=metadata, literal_binds=True)
    with context.begin_transaction():
        context.run_migrations()
elif config.attributes.get("connection") is not None:
    # Tests explicitly provide the isolated PostgreSQL connection.
    migrate(config.attributes["connection"])
else:
    with get_engine().connect() as connection:
        migrate(connection)

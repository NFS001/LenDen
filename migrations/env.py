from alembic import context

from app.db import get_engine
from app.models import Base
import app.verification_models  # noqa: F401  (registers verification tables on Base.metadata)

config = context.config


def migrate(connection):
    context.configure(connection=connection, target_metadata=Base.metadata)
    with context.begin_transaction():
        context.run_migrations()


if context.is_offline_mode():
    context.configure(dialect_name="postgresql", target_metadata=Base.metadata, literal_binds=True)
    with context.begin_transaction():
        context.run_migrations()
elif config.attributes.get("connection") is not None:
    # Tests explicitly provide the isolated PostgreSQL connection.
    migrate(config.attributes["connection"])
else:
    with get_engine().connect() as connection:
        migrate(connection)

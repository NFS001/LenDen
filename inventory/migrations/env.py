from alembic import context

from inventory.database import create_inventory_engine
from inventory.models import Base


engine = create_inventory_engine()
try:
    with engine.connect() as connection:
        context.configure(
            connection=connection,
            target_metadata=Base.metadata,
            version_table="inventory_alembic_version",
            include_name=lambda name, kind, parents: (
                kind != "table" or name in Base.metadata.tables
            ),
        )
        with context.begin_transaction():
            context.run_migrations()
finally:
    engine.dispose()

from alembic import context

from complaints.models import Base as ComplaintsBase

from inventory.database import create_inventory_engine
from inventory.models import Base


engine = create_inventory_engine()
metadata = [Base.metadata, ComplaintsBase.metadata]
try:
    with engine.connect() as connection:
        context.configure(
            connection=connection,
            target_metadata=metadata,
            version_table="inventory_alembic_version",
            include_name=lambda name, kind, parents: (
                kind != "table" or any(name in model.tables for model in metadata)
            ),
        )
        with context.begin_transaction():
            context.run_migrations()
finally:
    engine.dispose()

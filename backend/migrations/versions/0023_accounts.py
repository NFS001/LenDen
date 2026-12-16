"""Account recovery, receipt prices, complaint attachments."""
from alembic import op

revision = "accounts_0023"
down_revision = "operations_0022"
branch_labels = depends_on = None


def upgrade():
    op.execute("ALTER TABLE businesses ADD COLUMN recovery JSON")
    op.execute("ALTER TABLE fleet_drivers ADD COLUMN recovery JSON")
    op.execute("ALTER TABLE inventory_stock_movements ADD COLUMN unit_price NUMERIC(14,2), ADD COLUMN unit_cost NUMERIC(14,4)")
    op.execute("ALTER TABLE orders ADD COLUMN dispute_photos JSON")


def downgrade():
    raise RuntimeError("Keep transaction history on rollback.")

"""Optional brand for externally purchased shop stock."""
from alembic import op

revision = "store_brand_0020"
down_revision = "activity_0019"
branch_labels = depends_on = None


def upgrade():
    op.execute("ALTER TABLE inventory_stock_balances ADD COLUMN IF NOT EXISTS local_brand VARCHAR")


def downgrade():
    op.drop_column("inventory_stock_balances", "local_brand")

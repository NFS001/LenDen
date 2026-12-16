"""Private delivery challenge and separate advance invoice snapshot."""
from alembic import op

revision = "handoff_0021"
down_revision = "store_brand_0020"
branch_labels = depends_on = None


def upgrade():
    op.execute("ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery_challenge JSON, "
               "ADD COLUMN IF NOT EXISTS advance_document JSON, ADD COLUMN IF NOT EXISTS cash_request JSON")


def downgrade():
    for column in ("cash_request", "advance_document", "delivery_challenge"):
        op.drop_column("orders", column)

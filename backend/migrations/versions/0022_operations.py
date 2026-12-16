"""Keep route history, delivery reviews and refund amounts separate from payments."""
from alembic import op

revision = "operations_0022"
down_revision = "handoff_0021"
branch_labels = depends_on = None


def upgrade():
    op.execute("ALTER TABLE delivery_plans ADD COLUMN IF NOT EXISTS completed_driver_id INTEGER REFERENCES fleet_drivers(id), ADD COLUMN IF NOT EXISTS driver_position JSON")
    op.execute("ALTER TABLE orders ADD COLUMN IF NOT EXISTS quantity_review JSON")
    op.execute("ALTER TABLE invoice_adjustments ADD COLUMN IF NOT EXISTS refund_amount NUMERIC(16,2) NOT NULL DEFAULT 0 CHECK (refund_amount >= 0 AND refund_amount <= amount), ADD COLUMN IF NOT EXISTS refund_method VARCHAR(20)")


def downgrade():
    raise RuntimeError("Preserve refund records and completed routes. Roll back application code only.")

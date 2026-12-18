"""Keep cash acknowledgement and stock correction evidence separate."""
from alembic import op
import sqlalchemy as sa

revision = "reconciliation_0025"
down_revision = "pricing_0024"


def upgrade():
    op.add_column("inventory_stock_movements", sa.Column("shortage_case_id", sa.Integer()))
    op.add_column("retailer_return_cases", sa.Column("refund_received_at", sa.DateTime(timezone=True)))


def downgrade():
    if op.get_bind().scalar(sa.text("SELECT EXISTS(SELECT FROM inventory_stock_movements WHERE shortage_case_id IS NOT NULL) OR EXISTS(SELECT FROM retailer_return_cases WHERE refund_received_at IS NOT NULL)")):
        raise RuntimeError("Preserve reconciliation history before reverting.")
    op.drop_column("retailer_return_cases", "refund_received_at")
    op.drop_column("inventory_stock_movements", "shortage_case_id")

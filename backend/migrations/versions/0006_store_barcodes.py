"""Store-managed goods, pack barcodes and confirmed shop entrances."""
from alembic import op
import sqlalchemy as sa

revision = "store_items_0006"
down_revision = "identity_receipts_0005"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("inventory_stock_balances", sa.Column("local_name", sa.String(140)))
    op.create_table(
        "inventory_barcodes",
        sa.Column("store_id", sa.String(), primary_key=True),
        sa.Column("barcode", sa.String(80), primary_key=True),
        sa.Column("item_id", sa.Integer(), sa.ForeignKey("inventory_stock_balances.item_id"), nullable=False),
        sa.Column("units", sa.Integer(), nullable=False),
        sa.CheckConstraint("units > 0"),
    )
    op.add_column("delivery_plans", sa.Column("routing_method", sa.String(24), nullable=False, server_default="estimated_distance"))
    for name in ("entrance_lat", "entrance_lng"):
        op.add_column("businesses", sa.Column(name, sa.Float()))


def downgrade():
    op.drop_column("delivery_plans", "routing_method")
    op.drop_column("businesses", "entrance_lng")
    op.drop_column("businesses", "entrance_lat")
    op.drop_table("inventory_barcodes")
    op.drop_column("inventory_stock_balances", "local_name")

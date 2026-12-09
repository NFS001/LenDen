"""Join the account/order and inventory/complaint histories and add returns."""
from alembic import op
import sqlalchemy as sa

revision = "integration_0002"
down_revision = ("0001", "cmp_0003")
branch_labels = None
depends_on = None

movement_table = "inventory_stock_movements"
direction = "ck_inventory_movement_direction"


def upgrade():
    op.add_column("stock_allocations", sa.Column("units_per_pack", sa.Integer(), nullable=True))
    op.add_column("reorder_recommendations", sa.Column("active", sa.Boolean(), server_default=sa.true(), nullable=False))
    op.create_table(
        "retailer_delivery_receipts",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("line_id", sa.Integer(), sa.ForeignKey("order_items.id"), nullable=False),
        sa.Column("product_id", sa.Integer(), sa.ForeignKey("products.id"), nullable=False),
        sa.Column("item_id", sa.Integer(), sa.ForeignKey("inventory_stock_balances.item_id"), nullable=False),
        sa.Column("units", sa.Integer(), nullable=False),
        sa.Column("pack_size", sa.Integer(), nullable=False),
        sa.UniqueConstraint("line_id", "product_id"),
        sa.CheckConstraint("units > 0 AND pack_size > 0"),
    )
    op.create_table(
        "retailer_return_cases",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("receipt_id", sa.Integer(), sa.ForeignKey("retailer_delivery_receipts.id"), nullable=False),
        sa.Column("quantity", sa.Integer(), nullable=False),
        sa.Column("damage_id", sa.Integer(), sa.ForeignKey("inventory_stock_movements.movement_id")),
        sa.Column("reason", sa.String(), nullable=False),
        sa.Column("requested_remedy", sa.String(), nullable=False),
        sa.Column("request_id", sa.Uuid(), nullable=False),
        sa.UniqueConstraint("receipt_id", "request_id"),
        sa.Column("remedy", sa.String(), nullable=False),
        sa.Column("status", sa.String(), nullable=False),
        sa.Column("decision_reason", sa.String()),
        sa.Column("reference", sa.String()),
        sa.CheckConstraint("quantity > 0"),
    )
    op.create_index("ix_retailer_return_cases_receipt_id", "retailer_return_cases", ["receipt_id"])
    op.drop_constraint(direction, movement_table, type_="check")
    op.create_check_constraint(direction, movement_table,
        "(movement_type IN ('sale','damaged','return_handover') AND quantity_change < 0) OR "
        "(movement_type IN ('purchase_received','replacement_received') AND quantity_change > 0)")


def downgrade():
    op.drop_column("stock_allocations", "units_per_pack")
    op.drop_column("reorder_recommendations", "active")
    op.drop_constraint(direction, movement_table, type_="check")
    op.create_check_constraint(direction, movement_table,
        "(movement_type IN ('sale','damaged') AND quantity_change < 0) OR "
        "(movement_type = 'purchase_received' AND quantity_change > 0)")
    op.drop_table("retailer_return_cases")
    op.drop_table("retailer_delivery_receipts")

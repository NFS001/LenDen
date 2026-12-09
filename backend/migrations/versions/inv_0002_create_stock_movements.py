"""Create stock movement history for sales."""

from alembic import op
import sqlalchemy as sa

revision = "inv_0002"
down_revision = "inv_0001"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "inventory_stock_movements",
        sa.Column("movement_id", sa.Integer(), primary_key=True),
        sa.Column("item_id", sa.Integer(), sa.ForeignKey("inventory_stock_balances.item_id"), nullable=False),
        sa.Column("movement_type", sa.String(), nullable=False),
        sa.Column("quantity_change", sa.Integer(), nullable=False),
        sa.Column("recorded_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint("movement_type = 'sale' AND quantity_change < 0", name="ck_inventory_sale_movement"),
    )


def downgrade() -> None:
    op.drop_table("inventory_stock_movements")

"""Allow positive stock movements for purchases received."""

from alembic import op

revision = "inv_0003"
down_revision = "inv_0002"
branch_labels = None
depends_on = None

table = "inventory_stock_movements"


def upgrade() -> None:
    op.drop_constraint("ck_inventory_sale_movement", table, type_="check")
    op.create_check_constraint(
        "ck_inventory_movement_direction",
        table,
        "(movement_type = 'sale' AND quantity_change < 0) OR "
        "(movement_type = 'purchase_received' AND quantity_change > 0)",
    )


def downgrade() -> None:
    # PostgreSQL validates existing rows before restoring the sales-only rule.
    op.create_check_constraint(
        "ck_inventory_sale_movement", table, "movement_type = 'sale' AND quantity_change < 0"
    )
    op.drop_constraint("ck_inventory_movement_direction", table, type_="check")

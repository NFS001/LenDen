"""Allow damaged goods to reduce sellable stock."""

from alembic import op

revision = "inv_0004"
down_revision = "inv_0003"
branch_labels = None
depends_on = None

table = "inventory_stock_movements"
constraint = "ck_inventory_movement_direction"


def upgrade() -> None:
    op.drop_constraint(constraint, table, type_="check")
    op.create_check_constraint(
        constraint, table,
        "(movement_type IN ('sale', 'damaged') AND quantity_change < 0) OR "
        "(movement_type = 'purchase_received' AND quantity_change > 0)",
    )


def downgrade() -> None:
    op.drop_constraint(constraint, table, type_="check")
    op.create_check_constraint(
        constraint, table,
        "(movement_type = 'sale' AND quantity_change < 0) OR "
        "(movement_type = 'purchase_received' AND quantity_change > 0)",
    )

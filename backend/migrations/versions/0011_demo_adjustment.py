"""Record demo stock resets separately from sales and damage."""
from alembic import op
import sqlalchemy as sa

revision = "demo_adjustment_0011"
down_revision = "nid_checks_0010"
branch_labels = None
depends_on = None

table = "inventory_stock_movements"
constraint = "ck_inventory_movement_direction"
original = (
    "(movement_type IN ('sale', 'damaged', 'return_handover') AND quantity_change < 0) OR "
    "(movement_type IN ('purchase_received', 'replacement_received') AND quantity_change > 0)"
)


def upgrade():
    op.drop_constraint(constraint, table, type_="check")
    op.create_check_constraint(constraint, table, original + " OR (movement_type = 'demo_reset' AND quantity_change <> 0)")


def downgrade():
    if op.get_bind().scalar(sa.text("SELECT EXISTS (SELECT FROM inventory_stock_movements WHERE movement_type = 'demo_reset')")):
        raise RuntimeError("Restore a pre-reset snapshot to preserve demo adjustment history.")
    op.drop_constraint(constraint, table, type_="check")
    op.create_check_constraint(constraint, table, original)

"""Preserve existing counts while allowing measured retail quantities."""
from alembic import op
import sqlalchemy as sa

revision = "inventory_units_0012"
down_revision = "demo_adjustment_0011"
branch_labels = depends_on = None

balances = "inventory_stock_balances"
fields = [(balances, "quantity"), ("inventory_stock_movements", "quantity_change"),
          ("inventory_barcodes", "units")]


def upgrade():
    for table in ("products", balances):
        op.add_column(table, sa.Column("unit", sa.String(), nullable=False, server_default="piece"))
        op.create_check_constraint(f"ck_{table}_unit", table, "unit IN ('piece','kg','litre')")
    for table, field in fields:
        op.alter_column(table, field, type_=sa.Numeric(13, 3), existing_type=sa.Integer())
    op.create_check_constraint("ck_stock_whole_pieces", balances,
                               "unit <> 'piece' OR quantity = trunc(quantity)")
    # Only the known demo 1 kg retail packet has a safe one-to-one conversion.
    op.execute("""UPDATE products SET unit='kg' WHERE sku='DEMO-RICE' AND pack_label='5 x 1 kg'
                  AND supplier_id IN (SELECT id FROM businesses WHERE registration_mode='demo'
                  AND email='supplier-b@demo.lenden.invalid')""")
    op.execute("""UPDATE inventory_stock_balances b SET unit=p.unit FROM products p
                  WHERE b.sku_id=p.id::text AND p.unit='kg'""")


def downgrade():
    for table, field in fields:
        if op.get_bind().scalar(sa.text(
            f"SELECT EXISTS (SELECT 1 FROM {table} WHERE {field} <> trunc({field}))"
        )):
            raise RuntimeError("Downgrade would lose fractional stock. Restore a pre-upgrade backup.")
    op.drop_constraint("ck_stock_whole_pieces", balances)
    for table, field in fields:
        op.alter_column(table, field, type_=sa.Integer(), existing_type=sa.Numeric(13, 3))
    for table in ("products", balances):
        op.drop_constraint(f"ck_{table}_unit", table)
        op.drop_column(table, "unit")

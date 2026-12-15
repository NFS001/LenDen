"""Snapshot supplier terms, cash attestations and optional independent inspection."""
from alembic import op
import sqlalchemy as sa

revision = "payment_terms_0016"
down_revision = "ledger_0007"
branch_labels = depends_on = None


def upgrade():
    for table in ("businesses", "orders"):
        for name, default in (("advance_percent", "20"), ("credit_days", "14")):
            op.add_column(table, sa.Column(name, sa.Integer(), nullable=False, server_default=default))
    op.add_column("orders", sa.Column("payment_method", sa.String(24), nullable=False, server_default="flex"))
    op.add_column("orders", sa.Column("cash", sa.JSON(), nullable=False, server_default="{}"))
    op.add_column("payment_records", sa.Column("channel", sa.String(20), nullable=True))
    for col in ("agent_id", "assigned_by"):
        op.alter_column("delivery_inspections", col, nullable=True)


def downgrade():
    for col in ("agent_id", "assigned_by"):
        op.alter_column("delivery_inspections", col, nullable=False)
    op.drop_column("payment_records", "channel")
    op.drop_column("orders", "cash")
    op.drop_column("orders", "payment_method")
    for table in ("businesses", "orders"):
        for col in ("credit_days", "advance_percent"):
            op.drop_column(table, col)

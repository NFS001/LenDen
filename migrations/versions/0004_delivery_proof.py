"""Store scoped driver access and delivery proof."""

from alembic import op
import sqlalchemy as sa

revision = "delivery_proof_0004"
down_revision = "delivery_planning_0003"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("delivery_plans", sa.Column("driver_token_hash", sa.String(64)))
    op.add_column("delivery_plans", sa.Column("driver_token_expiry", sa.DateTime(timezone=True)))
    op.create_unique_constraint("uq_delivery_plans_driver_token", "delivery_plans", ["driver_token_hash"])
    op.create_table(
        "delivery_proofs",
        sa.Column("order_id", sa.Integer(), sa.ForeignKey("orders.id"), primary_key=True),
        sa.Column("recipient", sa.String(120), nullable=False),
        sa.Column("driver_reference", sa.String(100), nullable=False),
        sa.Column("delivered_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("quantities", sa.JSON(), nullable=False),
    )


def downgrade():
    op.drop_table("delivery_proofs")
    op.drop_constraint("uq_delivery_plans_driver_token", "delivery_plans", type_="unique")
    op.drop_column("delivery_plans", "driver_token_expiry")
    op.drop_column("delivery_plans", "driver_token_hash")

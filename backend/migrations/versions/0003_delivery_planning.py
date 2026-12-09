"""Add supplier delivery plans and assigned order stops."""

from alembic import op
import sqlalchemy as sa

revision = "delivery_planning_0003"
down_revision = "integration_0002"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "delivery_plans",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("supplier_id", sa.Integer(), sa.ForeignKey("businesses.id"), nullable=False),
        sa.Column("driver_reference", sa.String(100), nullable=False),
        sa.Column("delivery_date", sa.Date(), nullable=False),
        sa.Column("area", sa.String(140), nullable=False),
        sa.Column("capacity_packs", sa.Integer(), nullable=False),
        sa.Column("start_lat", sa.Float(), nullable=False),
        sa.Column("start_lng", sa.Float(), nullable=False),
        sa.CheckConstraint("capacity_packs > 0"),
        sa.CheckConstraint("start_lat BETWEEN -90 AND 90 AND start_lng BETWEEN -180 AND 180"),
    )
    op.create_index("ix_delivery_plans_supplier_id", "delivery_plans", ["supplier_id"])
    op.create_table(
        "delivery_plan_stops",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("plan_id", sa.Integer(), sa.ForeignKey("delivery_plans.id"), nullable=False),
        sa.Column("order_id", sa.Integer(), sa.ForeignKey("orders.id"), unique=True, nullable=False),
        sa.Column("packs", sa.Integer(), nullable=False),
        sa.Column("sequence", sa.Integer(), nullable=False),
        sa.Column("latitude", sa.Float(), nullable=False),
        sa.Column("longitude", sa.Float(), nullable=False),
        sa.Column("priority", sa.Boolean(), nullable=False),
        sa.CheckConstraint("packs > 0 AND sequence > 0"),
        sa.CheckConstraint("latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180"),
    )
    op.create_index("ix_delivery_plan_stops_plan_id", "delivery_plan_stops", ["plan_id"])


def downgrade():
    op.drop_table("delivery_plan_stops")
    op.drop_table("delivery_plans")

"""Supplier invitations, driver review and daily vehicle reservations."""
from alembic import op
import sqlalchemy as sa

revision = "driver_fleet_0013"
down_revision = "inventory_units_0012"
branch_labels = depends_on = None


def upgrade():
    op.create_table("fleet_drivers",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("supplier_id", sa.Integer, sa.ForeignKey("businesses.id"), nullable=False, index=True),
        sa.Column("phone", sa.String(16), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("invite_hash", sa.String(64), unique=True),
        sa.Column("otp_hash", sa.String(64)),
        sa.Column("invited_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("attempts", sa.Integer, nullable=False, server_default="0"),
        sa.Column("name", sa.String(80)),
        sa.Column("licence", sa.String(48)),
        sa.Column("expires", sa.Date),
        sa.Column("document", sa.String(100)),
        sa.Column("vehicle", sa.String(40)),
        sa.Column("plate", sa.String(48)),
        sa.Column("capacity", sa.Integer),
        sa.Column("available", sa.Boolean, nullable=False, server_default="true"),
        sa.Column("reviewed_by", sa.Integer, sa.ForeignKey("businesses.id")),
        sa.Column("reason", sa.String(250)),
        sa.Column("is_sample", sa.Boolean, nullable=False, server_default="false"))
    for field in ("phone", "licence", "plate"):
        op.create_index("uq_fleet_" + field, "fleet_drivers", [field], unique=True,
                        postgresql_where=sa.text("status = 'approved'"))
    op.add_column("delivery_plans", sa.Column("driver_id", sa.Integer, sa.ForeignKey("fleet_drivers.id")))
    op.add_column("delivery_plans", sa.Column("login_attempts", sa.Integer, nullable=False, server_default="0"))
    op.add_column("delivery_plans", sa.Column("otp_sent_at", sa.DateTime(timezone=True)))
    op.create_unique_constraint("uq_driver_day", "delivery_plans", ["driver_id", "delivery_date"])


def downgrade():
    op.drop_constraint("uq_driver_day", "delivery_plans", type_="unique")
    for field in ("driver_id", "login_attempts", "otp_sent_at"):
        op.drop_column("delivery_plans", field)
    op.drop_table("fleet_drivers")

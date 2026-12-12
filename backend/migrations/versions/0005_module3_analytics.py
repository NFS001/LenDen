"""Create shop analytics permissions for sales heatmap demand analytics (Feature 13)."""

from alembic import op
import sqlalchemy as sa

revision = "module3_analytics_0005"
down_revision = "delivery_proof_0004"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "shop_analytics_permissions",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("retailer_id", sa.Integer(), sa.ForeignKey("businesses.id"), nullable=False),
        sa.Column("supplier_id", sa.Integer(), sa.ForeignKey("businesses.id"), nullable=False),
        sa.Column("granted", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("granted_by_id", sa.Integer(), sa.ForeignKey("businesses.id"), nullable=False),
        sa.Column("granted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.UniqueConstraint("retailer_id", "supplier_id", name="uq_shop_analytics_retailer_supplier"),
        sa.CheckConstraint("retailer_id <> supplier_id", name="ck_shop_analytics_distinct_parties"),
    )
    op.create_index("ix_shop_analytics_retailer_id", "shop_analytics_permissions", ["retailer_id"])
    op.create_index("ix_shop_analytics_supplier_id", "shop_analytics_permissions", ["supplier_id"])


def downgrade():
    op.drop_index("ix_shop_analytics_supplier_id", table_name="shop_analytics_permissions")
    op.drop_index("ix_shop_analytics_retailer_id", table_name="shop_analytics_permissions")
    op.drop_table("shop_analytics_permissions")

"""Schedule promotions, restrict by shop area and retain order attribution."""
from alembic import op
import sqlalchemy as sa

revision = "campaigns_0018"
down_revision = "grocery_0017"
branch_labels = depends_on = None


def upgrade():
    op.add_column("offers", sa.Column("target_areas", sa.JSON(), nullable=False, server_default="[]"))
    op.add_column("offers", sa.Column("starts_at", sa.DateTime(timezone=True)))
    for table in ("order_items", "replacements"):
        op.add_column(table, sa.Column("campaign_id", sa.Integer()))


def downgrade():
    for table in ("order_items", "replacements"):
        op.drop_column(table, "campaign_id")
    op.drop_column("offers", "starts_at")
    op.drop_column("offers", "target_areas")

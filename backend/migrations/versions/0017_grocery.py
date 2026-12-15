"""Retail price and unit labels for packaged goods."""
from alembic import op
import sqlalchemy as sa

revision = "grocery_0017"
down_revision = "payment_terms_0016"
branch_labels = depends_on = None


def upgrade():
    op.add_column("products", sa.Column("retail_price", sa.Numeric(16, 2)))
    op.add_column("products", sa.Column("selling_label", sa.String(24)))


def downgrade():
    op.drop_column("products", "selling_label")
    op.drop_column("products", "retail_price")

"""Add optional local catalogue names and product pictures."""
from alembic import op
import sqlalchemy as sa

revision = "catalogue_ui_0009"
down_revision = "routing_depot_0008"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("products", sa.Column("name_bn", sa.String(140), nullable=True))
    op.add_column("products", sa.Column("image_path", sa.String(240), nullable=True))


def downgrade():
    op.drop_column("products", "image_path")
    op.drop_column("products", "name_bn")

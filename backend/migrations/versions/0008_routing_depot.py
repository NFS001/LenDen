"""Add persistent supplier depot coordinates for delivery route planning."""

from alembic import op
import sqlalchemy as sa

revision = "routing_depot_0008"
down_revision = "verification_hardening_0007"
branch_labels = None
depends_on = None


def upgrade():
    for name in ("depot_lat", "depot_lng"):
        op.add_column("businesses", sa.Column(name, sa.Float(), nullable=True))


def downgrade():
    for name in ("depot_lng", "depot_lat"):
        op.drop_column("businesses", name)

"""Private, optional profile thumbnails."""
from alembic import op
import sqlalchemy as sa

revision = "profile_photos_0015"
down_revision = "driver_accounts_0014"
branch_labels = depends_on = None


def upgrade():
    for table in ("businesses", "fleet_drivers"):
        op.add_column(table, sa.Column("profile_photo", sa.LargeBinary()))


def downgrade():
    for table in ("fleet_drivers", "businesses"):
        op.drop_column(table, "profile_photo")

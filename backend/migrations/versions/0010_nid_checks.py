"""Bind identity checks to the current hosted session."""
from alembic import op
import sqlalchemy as sa

revision = "nid_checks_0010"
down_revision = "catalogue_ui_0009"
branch_labels = None
depends_on = None

def upgrade():
    op.add_column("businesses", sa.Column("ekyc_session_id", sa.String(200)))
    op.add_column("businesses", sa.Column("ekyc_expires_at", sa.DateTime(timezone=True)))

def downgrade():
    op.drop_column("businesses", "ekyc_expires_at")
    op.drop_column("businesses", "ekyc_session_id")

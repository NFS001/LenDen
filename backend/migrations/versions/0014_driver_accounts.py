"""Driver credentials and persistent assignment notices."""
from alembic import op
import sqlalchemy as sa

revision = "driver_accounts_0014"
down_revision = "driver_fleet_0013"
branch_labels = depends_on = None


def upgrade():
    op.add_column("fleet_drivers", sa.Column("password_hash", sa.String(255)))
    op.add_column("fleet_drivers", sa.Column("locked_until", sa.DateTime(timezone=True)))
    op.add_column("delivery_plans", sa.Column("assigned_at", sa.DateTime(timezone=True)))
    op.add_column("delivery_plans", sa.Column("seen_at", sa.DateTime(timezone=True)))
    op.execute("UPDATE delivery_plans SET assigned_at=now() WHERE driver_id IS NOT NULL")
    op.execute("UPDATE fleet_drivers SET invite_hash=NULL, otp_hash=NULL, attempts=0")
    op.execute("UPDATE delivery_plans SET driver_token_hash=NULL, driver_token_expiry=NULL, otp_sent_at=NULL")
    op.execute("""UPDATE fleet_drivers f SET password_hash=b.password_hash,
               phone='+880170000000'||right(f.phone,1)
               FROM businesses b WHERE f.supplier_id=b.id AND f.is_sample
               AND b.registration_mode='demo' AND f.phone IN ('demo-1','demo-2','demo-3')""")


def downgrade():
    op.execute("UPDATE fleet_drivers SET phone='demo-'||right(phone,1) WHERE is_sample")
    for field in ("seen_at", "assigned_at"):
        op.drop_column("delivery_plans", field)
    for field in ("password_hash", "locked_until"):
        op.drop_column("fleet_drivers", field)

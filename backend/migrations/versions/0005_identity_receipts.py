"""Separate demo identities and keep expiring attempt receipts."""
from alembic import op
import sqlalchemy as sa

revision = "identity_receipts_0005"
down_revision = "delivery_proof_0004"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("businesses", sa.Column("registration_mode", sa.String(12), nullable=False, server_default="production"))
    op.execute("UPDATE businesses SET registration_mode = 'demo' WHERE role != 'admin'")
    op.add_column("businesses", sa.Column("identity_passed", sa.Boolean(), server_default=sa.false(), nullable=False))
    op.add_column("businesses", sa.Column("represents_id", sa.Integer(), sa.ForeignKey("businesses.id")))
    op.add_column("businesses", sa.Column("correction_document", sa.String(24)))
    op.add_column("verification_documents", sa.Column("licence_read", sa.String(32)))
    op.drop_constraint("review_decision", "verification_reviews", type_="check")
    op.create_check_constraint("review_decision", "verification_reviews", "decision IN ('approved', 'rejected', 'needs_review', 'pending')")
    for field in ("staff_active", "pricing_allowed"):
        op.add_column("businesses", sa.Column(field, sa.Boolean(), server_default=sa.false(), nullable=False))
    op.add_column("inventory_stock_movements", sa.Column("actor_id", sa.Integer(), sa.ForeignKey("businesses.id")))
    for table in ("order_history", "inventory_stock_movements"):
        op.add_column(table, sa.Column("actor_name", sa.String(120)))
    op.create_table(
        "identity_receipts",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("business_id", sa.Integer(), sa.ForeignKey("businesses.id"), nullable=False),
        sa.Column("mode", sa.String(12), nullable=False),
        sa.Column("outcome", sa.String(24), nullable=False),
        sa.Column("reference", sa.String(40), nullable=False, unique=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_identity_receipts_expires_at", "identity_receipts", ["expires_at"])


def downgrade():
    for table in ("order_history", "inventory_stock_movements"):
        op.drop_column(table, "actor_name")
    op.drop_column("inventory_stock_movements", "actor_id")
    for field in ("pricing_allowed", "staff_active", "represents_id"):
        op.drop_column("businesses", field)
    op.drop_constraint("review_decision", "verification_reviews", type_="check")
    op.execute("UPDATE verification_reviews SET decision='needs_review' WHERE decision='pending'")
    op.create_check_constraint("review_decision", "verification_reviews", "decision IN ('approved', 'rejected', 'needs_review')")
    op.drop_column("businesses", "correction_document")
    op.drop_column("verification_documents", "licence_read")
    op.drop_table("identity_receipts")
    op.drop_column("businesses", "identity_passed")
    op.drop_column("businesses", "registration_mode")

"""Harden Feature 1 verification schema for production adapters and workflows."""

from alembic import op
import sqlalchemy as sa

revision = "verification_hardening_0007"
down_revision = "store_items_0006"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("businesses", sa.Column("nid_subject_hash", sa.String(64), nullable=True))
    op.create_index("ix_businesses_nid_subject_hash", "businesses", ["nid_subject_hash"])
    op.add_column(
        "businesses",
        sa.Column("identity_mismatch_count", sa.Integer(), server_default=sa.text("0"), nullable=False),
    )
    op.add_column(
        "businesses",
        sa.Column("assistance_requested", sa.Boolean(), server_default=sa.false(), nullable=False),
    )
    op.add_column(
        "businesses",
        sa.Column("permanently_rejected", sa.Boolean(), server_default=sa.false(), nullable=False),
    )
    op.add_column("businesses", sa.Column("correction_items", sa.JSON(), nullable=True))
    op.add_column("businesses", sa.Column("staff_invite_code_hash", sa.String(64), nullable=True))
    op.add_column("businesses", sa.Column("staff_invite_expires_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("businesses", sa.Column("staff_confirmation_code_hash", sa.String(64), nullable=True))
    op.add_column(
        "businesses",
        sa.Column("staff_confirmation_expires_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column("businesses", sa.Column("pending_identity_update", sa.JSON(), nullable=True))

    op.add_column("identity_receipts", sa.Column("reason", sa.String(255), nullable=True))
    op.create_index("ix_identity_receipts_business_id", "identity_receipts", ["business_id"])

    op.drop_constraint("document_type", "verification_documents", type_="check")
    op.create_check_constraint(
        "document_type",
        "verification_documents",
        "doc_type IN ('trade_license', 'tin_certificate', 'authorization', 'nid', 'shop_photo', 'other')",
    )
    op.add_column("verification_documents", sa.Column("extracted_fields", sa.JSON(), nullable=True))
    op.add_column("verification_documents", sa.Column("storage_key", sa.String(255), nullable=True))


def downgrade():
    op.drop_column("verification_documents", "storage_key")
    op.drop_column("verification_documents", "extracted_fields")
    op.drop_constraint("document_type", "verification_documents", type_="check")
    op.execute("UPDATE verification_documents SET doc_type = 'other' WHERE doc_type = 'authorization'")
    op.create_check_constraint(
        "document_type",
        "verification_documents",
        "doc_type IN ('trade_license', 'tin_certificate', 'nid', 'shop_photo', 'other')",
    )

    op.drop_index("ix_identity_receipts_business_id", table_name="identity_receipts")
    op.drop_column("identity_receipts", "reason")

    for col in (
        "pending_identity_update",
        "staff_confirmation_expires_at",
        "staff_confirmation_code_hash",
        "staff_invite_expires_at",
        "staff_invite_code_hash",
        "correction_items",
        "permanently_rejected",
        "assistance_requested",
        "identity_mismatch_count",
    ):
        op.drop_column("businesses", col)
    op.drop_index("ix_businesses_nid_subject_hash", table_name="businesses")
    op.drop_column("businesses", "nid_subject_hash")

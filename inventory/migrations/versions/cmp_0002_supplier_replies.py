"""Keep supplier replies on their complaint."""

from alembic import op
import sqlalchemy as sa

revision = "cmp_0002"
down_revision = "cmp_0001"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "complaint_supplier_replies",
        sa.Column("reply_id", sa.Integer(), primary_key=True),
        sa.Column("complaint_id", sa.Integer(), sa.ForeignKey("complaints.complaint_id"), nullable=False),
        sa.Column("supplier_id", sa.String(), nullable=False),
        sa.Column("message", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint("message ~ '[^[:space:]]'", name="ck_supplier_reply_message"),
    )
    op.create_index("ix_complaint_supplier_replies_complaint_id", "complaint_supplier_replies", ["complaint_id"])


def downgrade() -> None:
    op.drop_table("complaint_supplier_replies")

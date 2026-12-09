"""Create order complaints with optional line references."""

from alembic import op
import sqlalchemy as sa

revision = "cmp_0001"
down_revision = "inv_0004"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "complaints",
        sa.Column("complaint_id", sa.Integer(), primary_key=True),
        sa.Column("order_id", sa.String(), nullable=False),
        sa.Column("order_line_id", sa.String(), nullable=True),
        sa.Column("store_id", sa.String(), nullable=False),
        sa.Column("supplier_id", sa.String(), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("status", sa.String(), server_default="open", nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint("description ~ '[^[:space:]]'", name="ck_complaints_description"),
        sa.CheckConstraint(
            "order_id ~ '[^[:space:]]' AND store_id ~ '[^[:space:]]' "
            "AND supplier_id ~ '[^[:space:]]' AND "
            "(order_line_id IS NULL OR order_line_id ~ '[^[:space:]]')",
            name="ck_complaints_external_ids",
        ),
    )


def downgrade() -> None:
    op.drop_table("complaints")

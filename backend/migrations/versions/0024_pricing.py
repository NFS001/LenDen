"""Exact offered price per pack."""
from alembic import op

revision="pricing_0024"
down_revision="accounts_0023"
branch_labels=depends_on=None


def upgrade():
    op.execute("ALTER TABLE offers ADD COLUMN fixed_price NUMERIC(16,2) CHECK(fixed_price >= 0)")


def downgrade():
    raise RuntimeError("Retain promotional prices on application rollback.")

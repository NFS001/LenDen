"""Create invoice, invoice item, payment and adjustment tables (Feature 14)."""

from alembic import op
import sqlalchemy as sa

revision = "module3_invoicing_0006"
down_revision = "module3_analytics_0005"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "invoices",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("invoice_number", sa.String(40), unique=True, nullable=False),
        sa.Column("supplier_order_id", sa.Integer(), sa.ForeignKey("orders.id"), unique=True, nullable=False),
        sa.Column("retailer_id", sa.Integer(), sa.ForeignKey("businesses.id"), nullable=False),
        sa.Column("supplier_id", sa.Integer(), sa.ForeignKey("businesses.id"), nullable=False),
        sa.Column("retailer_name", sa.String(120), nullable=False),
        sa.Column("retailer_address", sa.String(255), nullable=True),
        sa.Column("retailer_area", sa.String(100), nullable=True),
        sa.Column("supplier_name", sa.String(120), nullable=False),
        sa.Column("supplier_address", sa.String(255), nullable=True),
        sa.Column("supplier_tin", sa.String(20), nullable=True),
        sa.Column("currency", sa.String(3), server_default="BDT", nullable=False),
        sa.Column("gross_amount", sa.Numeric(16, 2), nullable=False),
        sa.Column("discount_amount", sa.Numeric(16, 2), nullable=False),
        sa.Column("subtotal_amount", sa.Numeric(16, 2), nullable=False),
        sa.Column("adjustment_total", sa.Numeric(16, 2), server_default="0.00", nullable=False),
        sa.Column("net_total", sa.Numeric(16, 2), nullable=False),
        sa.Column("paid_amount", sa.Numeric(16, 2), server_default="0.00", nullable=False),
        sa.Column("status", sa.String(24), server_default="unpaid", nullable=False),
        sa.Column("due_date", sa.Date(), nullable=True),
        sa.Column("issued_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint("currency = 'BDT'", name="ck_invoices_currency"),
        sa.CheckConstraint(
            "gross_amount >= 0 AND discount_amount >= 0 AND subtotal_amount >= 0 "
            "AND adjustment_total >= 0 AND net_total >= 0 AND paid_amount >= 0",
            name="ck_invoices_nonnegative_amounts",
        ),
        sa.CheckConstraint(
            "status IN ('unpaid', 'partially_paid', 'paid', 'overpaid')",
            name="ck_invoices_status",
        ),
    )
    op.create_index("ix_invoices_supplier_order_id", "invoices", ["supplier_order_id"])
    op.create_index("ix_invoices_retailer_id", "invoices", ["retailer_id"])
    op.create_index("ix_invoices_supplier_id", "invoices", ["supplier_id"])
    op.create_index("ix_invoices_due_date", "invoices", ["due_date"])

    op.create_table(
        "invoice_items",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("invoice_id", sa.Integer(), sa.ForeignKey("invoices.id"), nullable=False),
        sa.Column("order_item_id", sa.Integer(), sa.ForeignKey("order_items.id"), nullable=False),
        sa.Column(
            "receipt_id", sa.Integer(), sa.ForeignKey("retailer_delivery_receipts.id"), unique=True,
            nullable=False,
        ),
        sa.Column("product_id", sa.Integer(), sa.ForeignKey("products.id"), nullable=False),
        sa.Column("is_replacement", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("product_name", sa.String(140), nullable=False),
        sa.Column("pack_label", sa.String(80), nullable=False),
        sa.Column("pack_size", sa.Integer(), nullable=False),
        sa.Column("received_units", sa.Integer(), nullable=False),
        sa.Column("list_pack_price", sa.Numeric(16, 2), nullable=False),
        sa.Column("unit_pack_price", sa.Numeric(16, 2), nullable=False),
        sa.Column("offer_code", sa.String(64), nullable=True),
        sa.Column("offer_label", sa.String(100), nullable=True),
        sa.Column("offer_percent", sa.Numeric(5, 2), nullable=True),
        sa.Column("gross_amount", sa.Numeric(16, 2), nullable=False),
        sa.Column("discount_amount", sa.Numeric(16, 2), nullable=False),
        sa.Column("line_total", sa.Numeric(16, 2), nullable=False),
        sa.UniqueConstraint("invoice_id", "order_item_id", "product_id", name="uq_invoice_items_line_product"),
        sa.CheckConstraint("pack_size > 0 AND received_units > 0", name="ck_invoice_items_positive_quantities"),
        sa.CheckConstraint(
            "list_pack_price >= 0 AND unit_pack_price >= 0 AND gross_amount >= 0 "
            "AND discount_amount >= 0 AND line_total >= 0",
            name="ck_invoice_items_nonnegative_amounts",
        ),
    )
    op.create_index("ix_invoice_items_invoice_id", "invoice_items", ["invoice_id"])

    op.create_table(
        "payment_records",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("invoice_id", sa.Integer(), sa.ForeignKey("invoices.id"), nullable=True),
        sa.Column("supplier_order_id", sa.Integer(), sa.ForeignKey("orders.id"), nullable=True),
        sa.Column("retailer_id", sa.Integer(), sa.ForeignKey("businesses.id"), nullable=False),
        sa.Column("supplier_id", sa.Integer(), sa.ForeignKey("businesses.id"), nullable=False),
        sa.Column("payment_reference", sa.String(120), unique=True, nullable=False),
        sa.Column("provider", sa.String(40), nullable=False),
        sa.Column("payment_phase", sa.String(20), server_default="instalment", nullable=False),
        sa.Column("amount", sa.Numeric(16, 2), nullable=False),
        sa.Column("currency", sa.String(3), server_default="BDT", nullable=False),
        sa.Column("is_test", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("confirmation_status", sa.String(24), nullable=False),
        sa.Column("receipt_number", sa.String(40), unique=True, nullable=True),
        sa.Column("receipt_issued_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("reconciled_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("confirmed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint("amount > 0", name="ck_payment_records_positive_amount"),
        sa.CheckConstraint("currency = 'BDT'", name="ck_payment_records_currency"),
        sa.CheckConstraint(
            "payment_phase IN ('advance', 'balance', 'instalment', 'full')",
            name="ck_payment_records_phase",
        ),
        sa.CheckConstraint(
            "(is_test IS TRUE AND confirmation_status IN ('pending', 'test_confirmed', 'failed')) "
            "OR (is_test IS FALSE AND confirmation_status IN ('pending', 'verified', 'failed', 'reversed'))",
            name="ck_payment_records_test_isolation",
        ),
        sa.CheckConstraint(
            "receipt_number IS NULL OR (confirmation_status = 'verified' AND is_test IS FALSE)",
            name="ck_payment_records_receipt_requires_verified",
        ),
    )
    op.create_index("ix_payment_records_invoice_id", "payment_records", ["invoice_id"])
    op.create_index("ix_payment_records_supplier_order_id", "payment_records", ["supplier_order_id"])
    op.create_index("ix_payment_records_retailer_id", "payment_records", ["retailer_id"])
    op.create_index("ix_payment_records_supplier_id", "payment_records", ["supplier_id"])

    op.create_table(
        "invoice_adjustments",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("invoice_id", sa.Integer(), sa.ForeignKey("invoices.id"), nullable=False),
        sa.Column("supplier_order_id", sa.Integer(), sa.ForeignKey("orders.id"), nullable=False),
        sa.Column(
            "return_case_id", sa.Integer(), sa.ForeignKey("retailer_return_cases.id"), unique=True,
            nullable=False,
        ),
        sa.Column("adjustment_type", sa.String(24), nullable=False),
        sa.Column("return_settlement_reference", sa.String(350), nullable=True),
        sa.Column("amount", sa.Numeric(16, 2), nullable=False),
        sa.Column("currency", sa.String(3), server_default="BDT", nullable=False),
        sa.Column("applied_by_id", sa.Integer(), sa.ForeignKey("businesses.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint("amount > 0", name="ck_invoice_adjustments_positive_amount"),
        sa.CheckConstraint("currency = 'BDT'", name="ck_invoice_adjustments_currency"),
        sa.CheckConstraint(
            "adjustment_type IN ('refund', 'credit_note')", name="ck_invoice_adjustments_type"
        ),
    )
    op.create_index("ix_invoice_adjustments_invoice_id", "invoice_adjustments", ["invoice_id"])
    op.create_index("ix_invoice_adjustments_supplier_order_id", "invoice_adjustments", ["supplier_order_id"])


def downgrade():
    op.drop_index("ix_invoice_adjustments_supplier_order_id", table_name="invoice_adjustments")
    op.drop_index("ix_invoice_adjustments_invoice_id", table_name="invoice_adjustments")
    op.drop_table("invoice_adjustments")
    op.drop_index("ix_payment_records_supplier_id", table_name="payment_records")
    op.drop_index("ix_payment_records_retailer_id", table_name="payment_records")
    op.drop_index("ix_payment_records_supplier_order_id", table_name="payment_records")
    op.drop_index("ix_payment_records_invoice_id", table_name="payment_records")
    op.drop_table("payment_records")
    op.drop_index("ix_invoice_items_invoice_id", table_name="invoice_items")
    op.drop_table("invoice_items")
    op.drop_index("ix_invoices_due_date", table_name="invoices")
    op.drop_index("ix_invoices_supplier_id", table_name="invoices")
    op.drop_index("ix_invoices_retailer_id", table_name="invoices")
    op.drop_index("ix_invoices_supplier_order_id", table_name="invoices")
    op.drop_table("invoices")

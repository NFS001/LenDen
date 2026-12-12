"""Add independent inspection, correction and credit history records."""
from alembic import op

revision = "ledger_0007"
down_revision = "module3_invoicing_0006"
branch_labels = None
depends_on = None


def upgrade():
    op.drop_constraint("business_role", "businesses", type_="check")
    op.create_check_constraint("business_role", "businesses", "role IN ('retailer','supplier','admin','agent')")
    op.execute("""
CREATE TABLE delivery_inspections (
    order_id INTEGER NOT NULL,
    stop_id INTEGER NOT NULL,
    agent_id INTEGER NOT NULL,
    assigned_by INTEGER NOT NULL,
    assigned_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    witnessed_at TIMESTAMP WITH TIME ZONE,
    confirmed_at TIMESTAMP WITH TIME ZONE,
    witness_evidence VARCHAR,
    retailer_evidence VARCHAR,
    PRIMARY KEY (order_id),
    FOREIGN KEY(order_id) REFERENCES orders (id),
    CHECK (confirmed_at IS NULL OR witnessed_at IS NOT NULL),
    UNIQUE (stop_id),
    FOREIGN KEY(stop_id) REFERENCES delivery_plan_stops (id),
    FOREIGN KEY(agent_id) REFERENCES businesses (id),
    FOREIGN KEY(assigned_by) REFERENCES businesses (id)
)
""")
    op.execute("CREATE INDEX ix_delivery_inspections_agent_id ON delivery_inspections (agent_id)")
    op.execute("""
CREATE TABLE inspection_lines (
    allocation_id INTEGER NOT NULL,
    order_id INTEGER NOT NULL,
    expected INTEGER NOT NULL,
    pack_size INTEGER NOT NULL,
    unit_pack_price NUMERIC(16, 2) NOT NULL,
    delivered INTEGER,
    correct INTEGER,
    observation VARCHAR,
    accepted INTEGER,
    retailer_reason VARCHAR,
    PRIMARY KEY (allocation_id),
    CHECK (expected > 0 AND pack_size > 0 AND unit_pack_price >= 0),
    CHECK (delivered BETWEEN 0 AND expected AND correct BETWEEN 0 AND delivered),
    CHECK (accepted BETWEEN 0 AND expected),
    FOREIGN KEY(allocation_id) REFERENCES stock_allocations (id),
    FOREIGN KEY(order_id) REFERENCES delivery_inspections (order_id)
)
""")
    op.execute("CREATE INDEX ix_inspection_lines_order_id ON inspection_lines (order_id)")
    op.execute("""
CREATE TABLE inspection_reports (
    complaint_id INTEGER NOT NULL,
    order_id INTEGER NOT NULL,
    reporter_id INTEGER NOT NULL,
    accused_id INTEGER NOT NULL,
    category VARCHAR NOT NULL,
    evidence VARCHAR NOT NULL,
    PRIMARY KEY (complaint_id),
    CHECK (reporter_id <> accused_id AND category IN ('supplier_fault','receipt_denial')),
    UNIQUE (order_id, reporter_id),
    FOREIGN KEY(complaint_id) REFERENCES complaints (complaint_id),
    FOREIGN KEY(order_id) REFERENCES delivery_inspections (order_id),
    FOREIGN KEY(reporter_id) REFERENCES businesses (id),
    FOREIGN KEY(accused_id) REFERENCES businesses (id)
)
""")
    op.execute("CREATE INDEX ix_inspection_reports_accused_id ON inspection_reports (accused_id)")
    op.execute("CREATE INDEX ix_inspection_reports_order_id ON inspection_reports (order_id)")
    op.execute("""
CREATE TABLE ledger_corrections (
    id SERIAL NOT NULL,
    order_id INTEGER NOT NULL,
    request_id UUID NOT NULL,
    requester_id INTEGER NOT NULL,
    kind VARCHAR NOT NULL,
    reason VARCHAR NOT NULL,
    allocation_id INTEGER,
    payment_at TIMESTAMP WITH TIME ZONE,
    previous_units INTEGER,
    new_units INTEGER,
    payment_id INTEGER,
    report_id INTEGER,
    status VARCHAR DEFAULT 'pending' NOT NULL,
    resolved_by INTEGER,
    decision_reason VARCHAR,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    resolved_at TIMESTAMP WITH TIME ZONE,
    amount_change NUMERIC(16, 2),
    due_date DATE,
    PRIMARY KEY (id),
    UNIQUE (requester_id, request_id),
    CHECK (status IN ('pending','approved','rejected')),
    CHECK (new_units >= 0 AND previous_units >= 0),
    CHECK (kind IN ('accepted_units','void_payment','payment_time','overturn_report')),
    CHECK ((kind = 'accepted_units') = (allocation_id IS NOT NULL AND new_units IS NOT NULL)),
    CHECK ((kind IN ('void_payment','payment_time')) = (payment_id IS NOT NULL)),
    CHECK ((kind = 'payment_time') = (payment_at IS NOT NULL)),
    CHECK ((kind = 'overturn_report') = (report_id IS NOT NULL)),
    FOREIGN KEY(order_id) REFERENCES delivery_inspections (order_id),
    FOREIGN KEY(requester_id) REFERENCES businesses (id),
    FOREIGN KEY(allocation_id) REFERENCES inspection_lines (allocation_id),
    FOREIGN KEY(payment_id) REFERENCES payment_records (id),
    FOREIGN KEY(report_id) REFERENCES inspection_reports (complaint_id),
    FOREIGN KEY(resolved_by) REFERENCES businesses (id)
)
""")
    op.execute("CREATE INDEX ix_ledger_corrections_order_id ON ledger_corrections (order_id)")
    op.execute("""
CREATE TABLE manual_payment_verifications (
    payment_id INTEGER NOT NULL,
    verified_by INTEGER NOT NULL,
    evidence VARCHAR NOT NULL,
    PRIMARY KEY (payment_id),
    FOREIGN KEY(payment_id) REFERENCES payment_records (id),
    FOREIGN KEY(verified_by) REFERENCES businesses (id)
)
""")
    op.execute("""
CREATE TABLE late_invoice_incidents (
    invoice_id INTEGER NOT NULL,
    first_recorded_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    active BOOLEAN NOT NULL,
    PRIMARY KEY (invoice_id),
    FOREIGN KEY(invoice_id) REFERENCES invoices (id)
)
""")


def downgrade():
    # PostgreSQL refuses this downgrade if agent accounts still exist.
    op.drop_constraint("business_role", "businesses", type_="check")
    op.create_check_constraint("business_role", "businesses", "role IN ('retailer','supplier','admin')")
    op.drop_table("late_invoice_incidents")
    op.drop_table("manual_payment_verifications")
    op.drop_table("ledger_corrections")
    op.drop_table("inspection_reports")
    op.drop_table("inspection_lines")
    op.drop_table("delivery_inspections")

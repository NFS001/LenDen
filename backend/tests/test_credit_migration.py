from uuid import uuid4

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models.core import Business, Order
from app.models.ledger import LateIncident



def test_upgrade_preserves_base_and_legacy_invoices(demo):
    _, guarded, password = demo
    # The demo fixture first validates the loopback database and its name.
    schema = "lenden_test_upgrade_" + uuid4().hex
    engine = create_engine(guarded.url, connect_args={"options": f"-c search_path={schema}"})
    with guarded.begin() as conn:
        conn.exec_driver_sql(f'CREATE SCHEMA "{schema}"')
    try:
        config = Config("alembic.ini")
        with engine.connect() as conn:
            assert conn.scalar(text("select current_schema()")) == schema
            conn.commit()
            config.attributes["connection"] = conn
            command.upgrade(config, "profile_photos_0015")
            with Session(conn) as session, session.begin():
                # Insert against the historical columns, before payment terms exist.
                session.execute(text("""insert into businesses
                    (name,email,password_hash,role,verified,allows_pending_edits,allows_pending_cancellations)
                    values ('Shop','shop@example.org','disabled','retailer',true,true,true),
                           ('Supply','supply@example.org','disabled','supplier',true,true,true)"""))
                session.execute(text("""insert into orders
                    (retailer_id,supplier_id,request_id,request_hash,status,delivery_stage)
                    values (1,2,:key,'fixture','pending','not_dispatched')"""), {"key":uuid4()})
                orders = session.execute(select(Order.id, Order.status).order_by(Order.id)).all()
                accounts = session.scalars(select(Business.id).order_by(Business.id)).all()
            command.upgrade(config, "module3_invoicing_0006")
            conn.execute(
                text("""insert into invoices
                (invoice_number,supplier_order_id,retailer_id,supplier_id,retailer_name,supplier_name,
                 gross_amount,discount_amount,subtotal_amount,net_total,due_date)
                select 'LEGACY-FIXTURE',id,retailer_id,supplier_id,'Fictional shop','Fictional supplier',100,0,100,100,
                 current_date - 14 from orders order by id limit 1""")
            )
            conn.commit()
            command.upgrade(config, "head")
            assert conn.scalar(text("select version_num from alembic_version")) == "reconciliation_0025"
            assert conn.execute(select(Order.id, Order.status).order_by(Order.id)).all() == orders
            assert conn.scalars(select(Business.id).order_by(Business.id)).all() == accounts
            assert (
                conn.scalar(text("select net_total from invoices where invoice_number='LEGACY-FIXTURE'"))
                == 100
            )
            for table in (
                "delivery_inspections",
                "inspection_lines",
                "payment_records",
                "late_invoice_incidents",
            ):
                assert conn.scalar(text(f"select count(*) from {table}")) == 0
            inspector = inspect(conn)
            assert len(inspector.get_foreign_keys("ledger_corrections")) == 6
            assert {"order_id", "reporter_id"} in [
                set(c["column_names"]) for c in inspector.get_unique_constraints("inspection_reports")
            ]
            assert len(inspector.get_check_constraints("inspection_lines")) >= 3
            conn.commit()
            with pytest.raises(IntegrityError), conn.begin():
                conn.execute(
                    text("insert into late_invoice_incidents(invoice_id,active) values (-1,true)")
                )
        from scripts.reconcile_overdue import reconcile_all

        assert reconcile_all(engine) == 1
        with Session(engine) as db:
            assert db.scalar(select(LateIncident.invoice_id)) is None
    finally:
        engine.dispose()
        with guarded.begin() as conn:
            conn.exec_driver_sql(f'DROP SCHEMA "{schema}" CASCADE')

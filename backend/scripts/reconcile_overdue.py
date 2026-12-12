"""Persist the current evaluation under the same invoice lock used by payments."""

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.db import get_engine
from app.models.invoicing import Invoice
from app.services.invoicing import load_invoice
from app.services.ledger import reconcile_late


def reconcile_all(engine):
    with Session(engine) as session:
        ids = session.scalars(select(Invoice.id).order_by(Invoice.id)).all()
    for invoice_id in ids:
        with Session(engine) as session, session.begin():
            reconcile_late(session, load_invoice(session, invoice_id, lock=True))
    return len(ids)


if __name__ == "__main__":
    print(f"Evaluated {reconcile_all(get_engine())} invoices.")

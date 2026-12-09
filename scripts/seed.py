"""Create LenDen's fictional demo records in the configured development database."""

import os

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.auth import password_hasher
from app.db import get_engine
from app.models import Business


def demo_record(session, model, lookup, **values):
    record = session.scalar(select(model).filter_by(**lookup))
    if record is None:
        record = model(**lookup, **values)
        session.add(record)
        session.flush()
    return record


def seed_demo(session, password):
    if not 12 <= len(password) <= 256:
        raise ValueError("Set a local DEMO_PASSWORD of 12 to 256 characters before seeding.")
    # Serialise concurrent runs. Existing demo fields and order progress stay intact.
    session.execute(text("SELECT pg_advisory_xact_lock(47112026)"))
    hashed = password_hasher.hash(password)
    for alias, name, role, flexible in [
        ("retailer-a", "LenDen Demo Corner Shop", "retailer", False),
        ("retailer-b", "LenDen Demo Market", "retailer", False),
        ("supplier-a", "LenDen Demo Beverage Supply", "supplier", True),
        ("supplier-b", "LenDen Demo Pantry Supply", "supplier", False),
    ]:
        record = demo_record(
            session, Business, {"email": f"{alias}@demo.lenden.invalid"},
            name=name, role=role, password_hash=hashed, verified=True,
            verification_status="approved",
            allows_pending_edits=flexible, allows_pending_cancellations=flexible,
        )
        if record.role != role:
            raise ValueError("A demo account address is already assigned to a different role.")


def main():
    password = os.environ.get("DEMO_PASSWORD", "")
    if password.startswith("REPLACE_"):
        raise SystemExit("Replace the DEMO_PASSWORD placeholder in .env first.")
    with Session(get_engine()) as session, session.begin():
        seed_demo(session, password)
    print("LenDen demo records are ready. Previously seeded records were preserved.")


if __name__ == "__main__":
    main()

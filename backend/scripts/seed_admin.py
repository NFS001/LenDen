"""Create or update LenDen's administrator account from environment variables."""

import os

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.auth import password_hasher
from app.core.db import get_engine
from app.models.core import Business


def seed_admin(session: Session, email: str, password: str) -> Business:
    normalised_email = email.strip().lower()
    if not normalised_email:
        raise ValueError("Set ADMIN_EMAIL before seeding the administrator account.")
    if password.startswith("REPLACE_"):
        raise ValueError("Replace the ADMIN_PASSWORD placeholder in .env first.")
    if not 12 <= len(password) <= 256:
        raise ValueError("Set ADMIN_PASSWORD to 12 to 256 characters before seeding.")

    record = session.scalar(select(Business).where(Business.email == normalised_email))
    hashed = password_hasher.hash(password)
    if record is None:
        record = Business(
            email=normalised_email,
            name="LenDen Administrator",
            role="admin",
            password_hash=hashed,
            verified=True,
            verification_status="approved",
            allows_pending_edits=False,
            allows_pending_cancellations=False,
        )
        session.add(record)
        session.flush()
    elif record.role != "admin":
        raise ValueError("The configured ADMIN_EMAIL is already assigned to a non-admin role.")
    else:
        record.password_hash = hashed
        record.verified = True
        record.verification_status = "approved"
        session.flush()
    return record


def main() -> None:
    email = os.environ.get("ADMIN_EMAIL", "")
    password = os.environ.get("ADMIN_PASSWORD", "")
    try:
        with Session(get_engine()) as session, session.begin():
            seed_admin(session, email, password)
    except ValueError as exc:
        raise SystemExit(str(exc)) from None
    print("LenDen administrator account is ready.")


if __name__ == "__main__":
    main()

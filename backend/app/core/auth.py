from datetime import datetime, timedelta, timezone
import os
import secrets
from typing import Annotated

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from fastapi import Depends, HTTPException, Request
from app.services.access import effective, enforce
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
import jwt
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.db import get_session
from app.core.environment import registration_mode
from app.models.core import Business

Database = Annotated[Session, Depends(get_session)]
bearer = HTTPBearer(auto_error=False)
password_hasher = PasswordHasher()
dummy_hash = password_hasher.hash(secrets.token_urlsafe(32))
TOKEN_SECONDS = 3600
TOKEN_ISSUER = "lenden-backend"


def token_secret():
    secret = os.environ.get("APP_SECRET", "")
    if len(secret) < 32:
        raise RuntimeError("Set APP_SECRET to a random value of at least 32 characters.")
    return secret


def unauthorized():
    return HTTPException(
        401,
        "Invalid credentials or expired access token.",
        headers={"WWW-Authenticate": "Bearer"},
    )


def authenticate_business(session: Session, email: str, password: str) -> Business:
    normalised = email.strip().lower()
    business = session.scalar(select(Business).where(Business.email == normalised))
    try:
        password_hasher.verify(business.password_hash if business else dummy_hash, password)
    except (VerificationError, InvalidHashError):
        raise unauthorized() from None
    if business is None or (business.role != "admin" and business.registration_mode != registration_mode()):
        raise unauthorized()
    if business.suspended:
        raise unauthorized()
    return business


def create_access_token(business: Business) -> str:
    now = datetime.now(timezone.utc)
    return jwt.encode(
        {
            "sub": str(business.id),
            "role": business.role,
            "version": business.session_version,
            "iat": now,
            "exp": now + timedelta(seconds=TOKEN_SECONDS),
            "iss": TOKEN_ISSUER,
        },
        token_secret(),
        algorithm="HS256",
    )


def current_account(
    request: Request,
    session: Database,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
):
    if credentials is None:
        raise unauthorized()
    try:
        claims = jwt.decode(
            credentials.credentials,
            token_secret(),
            algorithms=["HS256"],
            issuer=TOKEN_ISSUER,
            options={"require": ["sub", "iat", "exp", "iss"]},
        )
        business_id = int(claims["sub"])
        if not 0 < business_id <= 2_147_483_647:
            raise ValueError("Invalid business ID")
    except (jwt.InvalidTokenError, ValueError):
        raise unauthorized() from None
    business = session.get(Business, business_id)
    if business is None or claims.get("role") != business.role:
        raise unauthorized()
    if business.role != "admin" and business.registration_mode != registration_mode():
        raise unauthorized()
    if business.suspended or claims.get("version", 0) != business.session_version:
        raise unauthorized()
    if business.represents_id:
        owner = session.get(Business, business.represents_id)
        if not owner or owner.suspended:
            raise unauthorized()
    enforce(request, business)
    if business.represents_id:
        session.info["staff_rights"] = effective(business)
    session.info["audit_actor"] = (f"{business.role}:{business.id}", business.name)
    return business


def operating_account(session: Database, business: Annotated[Business, Depends(current_account)]):
    session.info["actor_id"] = business.id
    session.info["actor_name"] = business.owner_name or business.name
    if business.represents_id is None:
        return business
    if not business.verified or not business.staff_active:
        raise HTTPException(403, "Staff access is inactive.")
    owner = session.get(Business, business.represents_id)
    if not owner or owner.suspended or not owner.verified or owner.registration_mode != business.registration_mode:
        raise HTTPException(403, "Business approval is required.")
    session.info["staff_pricing"] = business.pricing_allowed
    return owner


def current_business(business: Annotated[Business, Depends(operating_account)]):
    if not business.verified:
        raise HTTPException(403, "Business verification is required.")
    return business


def retailer(business: Annotated[Business, Depends(current_business)]):
    if business.role != "retailer":
        raise HTTPException(403, "A retailer account is required.")
    return business


def supplier(business: Annotated[Business, Depends(current_business)]):
    if business.role != "supplier":
        raise HTTPException(403, "A supplier account is required.")
    return business


def browsing_retailer(business: Annotated[Business, Depends(operating_account)]):
    if business.role != "retailer":
        raise HTTPException(403, "A retailer account is required.")
    if business.verification_status == "rejected":
        raise HTTPException(403, "Rejected accounts cannot browse the catalogue.")
    return business


def listing_supplier(business: Annotated[Business, Depends(operating_account)]):
    if business.role != "supplier":
        raise HTTPException(403, "A supplier account is required.")
    if business.verification_status == "rejected":
        raise HTTPException(403, "Rejected accounts cannot edit product drafts.")
    return business


BrowsingRetailer = Annotated[Business, Depends(browsing_retailer)]
ListingSupplier = Annotated[Business, Depends(listing_supplier)]
Account = Annotated[Business, Depends(current_account)]
Retailer = Annotated[Business, Depends(retailer)]
Supplier = Annotated[Business, Depends(supplier)]

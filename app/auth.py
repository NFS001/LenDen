from datetime import datetime, timedelta, timezone
import os
import secrets
from typing import Annotated

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from fastapi import APIRouter, Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
import jwt
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import get_session
from app.models import Business
from app.schemas import AccessToken, Login

router = APIRouter(prefix="/auth", tags=["Authentication"])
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
    return HTTPException(401, "Invalid credentials or expired access token.",
                         headers={"WWW-Authenticate": "Bearer"})


@router.post("/login", response_model=AccessToken)
def login(data: Login, session: Database):
    email = data.email.strip().lower()
    business = session.scalar(select(Business).where(Business.email == email))
    try:
        password_hasher.verify(business.password_hash if business else dummy_hash, data.password)
    except (VerificationError, InvalidHashError):
        raise unauthorized() from None
    if business is None:
        raise unauthorized()
    now = datetime.now(timezone.utc)
    token = jwt.encode(
        {"sub": str(business.id), "iat": now, "exp": now + timedelta(seconds=TOKEN_SECONDS),
         "iss": TOKEN_ISSUER},
        token_secret(),
        algorithm="HS256",
    )
    return AccessToken(access_token=token, expires_in=TOKEN_SECONDS)


def current_account(
    session: Database,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
):
    if credentials is None:
        raise unauthorized()
    try:
        claims = jwt.decode(
            credentials.credentials, token_secret(), algorithms=["HS256"],
            issuer=TOKEN_ISSUER, options={"require": ["sub", "iat", "exp", "iss"]},
        )
        business_id = int(claims["sub"])
        if not 0 < business_id <= 2_147_483_647:
            raise ValueError("Invalid business ID")
    except (jwt.InvalidTokenError, ValueError):
        raise unauthorized() from None
    business = session.get(Business, business_id)
    if business is None:
        raise unauthorized()
    return business


def current_business(business: Annotated[Business, Depends(current_account)]):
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


Account = Annotated[Business, Depends(current_account)]
Retailer = Annotated[Business, Depends(retailer)]
Supplier = Annotated[Business, Depends(supplier)]

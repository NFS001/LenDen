from fastapi import APIRouter, HTTPException
from sqlalchemy import select
from app.models.core import Business
from app.services.activity import audit

from app.core.auth import (
    unauthorized,
    TOKEN_SECONDS,
    Database,
    authenticate_business,
    create_access_token,
)
from app.views.common import AccessToken, Login

router = APIRouter(prefix="/auth", tags=["Authentication"])


@router.post("/login", response_model=AccessToken)
def login(data: Login, session: Database):
    return sign_in(data, session, admin=False)


@router.post("/admin/login", response_model=AccessToken)
def admin_login(data: Login, session: Database):
    return sign_in(data, session, admin=True)


def sign_in(data: Login, session: Database, *, admin: bool):
    try:
        business = authenticate_business(session, data.email, data.password)
        if (business.role == "admin") != admin:
            raise unauthorized()
    except HTTPException:
        target=session.scalar(select(Business.id).filter_by(email=data.email.strip().lower()))
        if target:
            audit(session, ("anonymous","Unauthenticated"), "Login failed", f"Business {target}", {})
            session.commit()
        raise
    audit(session,(f"{business.role}:{business.id}",business.name),"Signed in",f"Business {business.id}",{})
    session.commit()
    token = create_access_token(business)
    return AccessToken(access_token=token, expires_in=TOKEN_SECONDS)

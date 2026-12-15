from fastapi import APIRouter

from app.core.auth import (
    TOKEN_SECONDS,
    Database,
    authenticate_business,
    create_access_token,
)
from app.services import audit
from app.views.common import AccessToken, Login

router = APIRouter(prefix="/auth", tags=["Authentication"])


@router.post("/login", response_model=AccessToken)
def login(data: Login, session: Database):
    business = authenticate_business(session, data.email, data.password)
    audit.record(
        session,
        actor=business,
        action="login_succeeded",
        record_type="auth",
        record_id=business.id,
        detail="User signed in",
    )
    session.commit()
    token = create_access_token(business)
    return AccessToken(access_token=token, expires_in=TOKEN_SECONDS)

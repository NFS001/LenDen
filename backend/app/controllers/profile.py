from fastapi import APIRouter, Response
from pydantic import BaseModel, ConfigDict

from app.core.auth import Account, Database
from app.controllers.delivery import Credentials, current_driver
from app.services.profile import profile, thumbnail

router = APIRouter(tags=["My profile"])


class Photo(BaseModel):
    model_config = ConfigDict(extra="forbid")
    photo: str | None


def update(session, account, data, response):
    account.profile_photo = thumbnail(data.photo)
    session.commit()
    return profile(account, response)


@router.get("/account/profile")
def my_profile(account: Account, response: Response):
    return profile(account, response)


@router.put("/account/profile")
def save_profile(data: Photo, account: Account, session: Database, response: Response):
    return update(session, account, data, response)


@router.get("/driver/profile")
def driver_profile(session: Database, credentials: Credentials, response: Response):
    driver = current_driver(session, credentials)
    return {**profile(driver, response), "available": driver.available}


@router.put("/driver/profile")
def save_driver_profile(data: Photo, session: Database, credentials: Credentials, response: Response):
    return update(session, current_driver(session, credentials), data, response)

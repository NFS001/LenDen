import base64
import httpx
import pytest
from fastapi import HTTPException

from app.services.adapters.storage import get_document_storage
from app.services.adapters.supabase import Bucket, PUBLIC, PROJECT, save_photo, photo64, evidence_photos
from scripts.storage_copy import assets, copy_files, setup


@pytest.fixture
def remote(monkeypatch):
    monkeypatch.setenv("DOCUMENT_STORAGE_BACKEND", "supabase")
    monkeypatch.setenv("SUPABASE_SECRET_KEY", "sb_secret_test")
    objects = {}

    def request(method, url, headers, **kw):
        assert url.startswith(PROJECT + "/storage/v1/")
        assert headers["apikey"] == "sb_secret_test"
        route = url.split("/storage/v1/")[1]
        if route == "bucket":
            return httpx.Response(200, json=[])
        if route.startswith("bucket/"):
            return httpx.Response(200, json={"public": route.endswith(PUBLIC)})
        key = route.removeprefix("object/").removeprefix("authenticated/")
        if method == "POST":
            objects[key] = kw["content"]
        elif method == "DELETE":
            del objects[key + "/" + kw["json"]["prefixes"][0]]
        elif key not in objects:
            return httpx.Response(404)
        return httpx.Response(200, content=objects.get(key, b""))

    monkeypatch.setattr(httpx, "request", request)
    return objects


def test_photo_roundtrip(remote):
    for folder in ("profiles", "evidence"):
        ref = save_photo(b"photo", folder)
        assert ref != b"photo"
        assert photo64(ref, folder) == photo64(b"photo")
        if folder == "evidence":
            assert evidence_photos({"retailer": base64.b64encode(ref).decode()})["retailer"] == photo64(b"photo")
            with pytest.raises(HTTPException):
                photo64(ref)
    remote[next(iter(remote))] = b"wrong"
    with pytest.raises(HTTPException):
        photo64(save_reference())


def save_reference():
    from app.services.adapters.supabase import PREFIX, photo_key
    return PREFIX + photo_key("profiles", b"photo").encode()


def test_documents(remote):
    bucket = get_document_storage()
    bucket.put("drivers/test.pdf", b"doc", "application/pdf")
    assert bucket.read("drivers/test.pdf") == b"doc"
    bucket.delete("drivers/test.pdf")
    with pytest.raises(HTTPException) as error:
        bucket.read("drivers/test.pdf")
    assert error.value.status_code == 404
    for key in ("../secret", "/bad", "a//b", "other?query"):
        with pytest.raises(ValueError):
            bucket.read(key)
    with pytest.raises(ValueError):
        Bucket(PUBLIC).read("drivers/test.pdf")


def test_public_copy(remote):
    assert copy_files(Bucket(PUBLIC), assets()) == len(remote) > 0
    assert all(k.startswith(PUBLIC + "/") and not k.endswith(".html") for k in remote)


def test_private_access_probe(remote, monkeypatch):
    monkeypatch.setattr(httpx, "get", lambda url: httpx.Response(400))
    setup(Bucket())
    assert not remote
    monkeypatch.setattr(httpx, "get", lambda url: httpx.Response(200))
    with pytest.raises(RuntimeError):
        setup(Bucket())
    assert not remote


def test_missing_secret(remote, monkeypatch):
    monkeypatch.delenv("SUPABASE_SECRET_KEY")
    with pytest.raises(RuntimeError):
        get_document_storage()


@pytest.mark.parametrize("role", ["retailer", "supplier", "driver"])
def test_account_photo_access(demo, remote, role):
    from test_profiles import test_private_photo_registration_and_change, test_driver_photo_separate_from_business

    if role == "driver":
        test_driver_photo_separate_from_business(demo)
    else:
        test_private_photo_registration_and_change(demo, role)
    assert remote and all(key.startswith("lenden-private/profiles/") for key in remote)

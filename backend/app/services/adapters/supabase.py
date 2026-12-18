"""Server-only storage. Existing controllers still authorize every private read."""
import base64
import hashlib
import os
import re

import httpx
from fastapi import HTTPException

PROJECT = "https://fbzelesjtpmahaaeiwvb.supabase.co"
PUBLIC = "lenden-public"
PRIVATE = "lenden-private"


def enabled():
    return os.getenv("DOCUMENT_STORAGE_BACKEND", "").strip().lower() == "supabase"


class Bucket:
    def __init__(self, name=PRIVATE):
        secret = os.getenv("SUPABASE_SECRET_KEY", "").strip()
        if name not in (PRIVATE, PUBLIC) or not secret.startswith("sb_secret_"):
            raise RuntimeError("Configure the server Supabase secret key.")
        self.name = name
        self.headers = {"apikey": secret}

    def request(self, method, path, **kwargs):
        headers = {**self.headers, **kwargs.pop("headers", {})}
        try:
            response = httpx.request(method, PROJECT + "/storage/v1/" + path,
                                     headers=headers, timeout=15, **kwargs)
        except httpx.HTTPError:
            raise HTTPException(503, "File storage unavailable.") from None
        if not response.is_success:
            if response.status_code == 404 or (
                response.status_code == 400 and '"NoSuchKey"' in response.text
            ):
                raise HTTPException(404, "File not found.")
            raise HTTPException(503, f"Storage request failed ({response.status_code}).")
        return response

    def path(self, key):
        if not re.fullmatch(r"[A-Za-z0-9_./ -]+", key) or any(
            part in ("", ".", "..") for part in key.split("/")
        ):
            raise ValueError("Invalid file path.")
        if self.name == PUBLIC and not key.startswith(("products/", "brands/", "categories/", "payments/")):
            raise ValueError("Invalid asset folder.")
        return self.name + "/" + key

    def put(self, key, data, content_type):
        self.request("POST", "object/" + self.path(key), content=data,
                     headers={"Content-Type": content_type, "x-upsert": "true",
                              "Cache-Control": "max-age=3600" if self.name == PUBLIC else "no-store"})

    def read(self, key):
        return self.request("GET", "object/authenticated/" + self.path(key)).content

    def delete(self, key):
        self.path(key)
        self.request("DELETE", "object/" + self.name, json={"prefixes": [key]})


def photo_key(folder, data):
    return f"{folder}/{hashlib.sha256(data).hexdigest()}.jpg"


PREFIX = b"supabase:v1:"


def save_photo(data, folder="profiles"):
    if not enabled():
        return data
    key = photo_key(folder, data)
    Bucket().put(key, data, "image/jpeg")
    return PREFIX + key.encode("ascii")


def photo64(data, folder="profiles"):
    if data.startswith(PREFIX):
        key = data[len(PREFIX):].decode("ascii")
        if not re.fullmatch(folder + r"/[0-9a-f]{64}[.]jpg", key):
            raise HTTPException(404, "Invalid photo reference.")
        data = Bucket().read(key)
        if photo_key(folder, data) != key:
            raise HTTPException(503, "Photo integrity check failed.")
    return base64.b64encode(data).decode("ascii")


def evidence_photos(photos):
    return {role: photo64(base64.b64decode(value), "evidence") for role, value in photos.items()}

"""Copy and verify LenDen files. Never remove originals or change database rows."""
import argparse
import hashlib
import json
import base64
from pathlib import Path
from uuid import uuid4

import httpx
from dotenv import load_dotenv
from PIL import Image

from app.services.adapters.supabase import Bucket, PROJECT, PUBLIC, PRIVATE, PREFIX, photo_key

ROOT = Path(__file__).resolve().parents[2]


def assets():
    root = ROOT / "frontend/public"
    for folder in ("products", "brands", "categories", "payments"):
        for file in sorted((root / folder).rglob("*")):
            if file.suffix.lower() in (".jpeg", ".jpg", ".png", ".webp"):
                with Image.open(file) as image:
                    mime = Image.MIME[image.format]
                    image.verify()
                yield file.relative_to(root).as_posix(), file.read_bytes(), mime


def private_files():
    from app.core.db import get_engine
    from app.services.verification import _detect_file_type

    engine = get_engine()
    if engine.url.database != "lenden_web" or engine.url.host not in (
        "ep-empty-recipe-biawcpcv.c-5.ap-southeast-1.aws.neon.tech",
        "ep-empty-recipe-biawcpcv-pooler.c-5.ap-southeast-1.aws.neon.tech",
    ):
        raise SystemExit("Check the verified Neon production host and database before copying.")
    with engine.connect() as conn:
        conn.exec_driver_sql("SET TRANSACTION READ ONLY")
        for key, data in conn.exec_driver_sql("SELECT key,payload FROM web_documents"):
            yield key, data, _detect_file_type(data)[1]
        for table in ("businesses", "fleet_drivers"):
            for data in conn.exec_driver_sql(
                f"SELECT profile_photo FROM {table} WHERE profile_photo IS NOT NULL"
            ).scalars():
                if not data.startswith(PREFIX):
                    yield photo_key("profiles", data), data, "image/jpeg"
        for cases in conn.exec_driver_sql(
            "SELECT dispute_photos FROM orders WHERE dispute_photos IS NOT NULL"
        ).scalars():
            for photos in (cases or {}).values():
                for value in photos.values():
                    data = base64.b64decode(value, validate=True)
                    if not data.startswith(PREFIX):
                        yield photo_key("evidence", data), data, "image/jpeg"


def setup(bucket):
    public = bucket.name == PUBLIC
    types = ["image/png", "image/jpeg", "image/webp"]
    if not public:
        types.append("application/pdf")
    existing = bucket.request("GET", "bucket").json()
    if not any(b["name"] == bucket.name for b in existing):
        bucket.request("POST", "bucket", json=dict(id=bucket.name, name=bucket.name,
                       public=public, allowed_mime_types=types, file_size_limit=10485760))
    info = bucket.request("GET", "bucket/" + bucket.name).json()
    if info["public"] != public:
        raise RuntimeError("Unexpected bucket visibility. Stopping.")
    # No customer data until anonymous access has been checked.
    key = "products/check-" + uuid4().hex + ".png"
    data = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=")
    bucket.put(key, data, "image/png")
    try:
        if bucket.read(key) != data:
            raise RuntimeError("Authenticated read failed")
        response = httpx.get(PROJECT + "/storage/v1/object/public/" + bucket.path(key))
        if public and response.content != data or not public and response.status_code not in (400,401,403,404):
            raise RuntimeError("Unexpected anonymous access")
    finally:
        bucket.delete(key)


def copy_files(bucket, rows):
    count = 0
    for key, data, mime in rows:
        bucket.put(key, data, mime)
        if bucket.read(key) != data:
            raise RuntimeError("File verification failed")
        count += 1
    return count


if __name__ == "__main__":
    load_dotenv(ROOT / "backend/.env", interpolate=False)
    parser = argparse.ArgumentParser()
    parser.add_argument("--verify-public", action="store_true")
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--private", action="store_true")
    args = parser.parse_args()
    if args.verify_public:
        manifest = json.loads(Path(__file__).with_name("public-assets.json").read_text())
        with httpx.Client(timeout=30) as client:
            for path, digest in manifest.items():
                response = client.get(PROJECT + "/storage/v1/object/public/" + PUBLIC + path)
                response.raise_for_status()
                if hashlib.sha256(response.content).hexdigest() != digest:
                    raise RuntimeError(f"Unexpected image contents at {path}")
        print("Verified hosted images:", len(manifest))
    elif not args.apply:
        print("Local public images checked:", sum(1 for _ in assets()))
    else:
        for name in ([PRIVATE] if args.private else [PUBLIC]):
            bucket = Bucket(name)
            setup(bucket)
            print(name, "copies verified:", copy_files(bucket, private_files() if args.private else assets()))

"""Document storage abstraction (local UPLOAD_DIR for dev/demo, S3-compatible for production)."""

from datetime import datetime, timezone
import hashlib
import hmac
import os
from pathlib import Path
from typing import Protocol
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlparse
from urllib.request import Request, urlopen

from fastapi import HTTPException

from app.core.environment import registration_mode


def upload_dir() -> Path:
    return Path(os.environ.get("UPLOAD_DIR", "uploads"))


class DocumentStorage(Protocol):
    def put(self, key: str, data: bytes, content_type: str) -> None: ...

    def read(self, key: str) -> bytes: ...

    def delete(self, key: str) -> None: ...


class LocalDocumentStorage:
    def __init__(self, base_dir: Path) -> None:
        self.base_dir = base_dir.resolve()

    def _resolve(self, key: str) -> Path:
        target = (self.base_dir / key).resolve()
        if target != self.base_dir and self.base_dir not in target.parents:
            raise ValueError("Invalid document storage key.")
        return target

    def put(self, key: str, data: bytes, content_type: str) -> None:
        path = self._resolve(key)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)

    def read(self, key: str) -> bytes:
        path = self._resolve(key)
        if not path.is_file():
            raise HTTPException(404, "Document file not found.")
        return path.read_bytes()

    def delete(self, key: str) -> None:
        try:
            self._resolve(key).unlink(missing_ok=True)
        except OSError:
            pass


class S3DocumentStorage:
    """Minimal AWS SigV4 S3/R2/Neon Object Storage HTTP client using stdlib."""

    def __init__(
        self,
        endpoint_url: str,
        bucket: str,
        access_key: str,
        secret_key: str,
        region: str = "us-east-1",
    ) -> None:
        self.endpoint_url = endpoint_url.rstrip("/")
        self.bucket = bucket
        self.access_key = access_key
        self.secret_key = secret_key
        self.region = region

    def _sign_headers(self, method: str, key: str, body: bytes, extra: dict[str, str] | None = None) -> tuple[str, dict[str, str]]:
        now = datetime.now(timezone.utc)
        amz_date = now.strftime("%Y%m%dT%H%M%SZ")
        date_stamp = now.strftime("%Y%m%d")
        parsed = urlparse(self.endpoint_url)
        host = parsed.netloc
        base_path = parsed.path.rstrip("/")
        canonical_uri = f"{base_path}/{quote(self.bucket)}/{quote(key.lstrip('/'), safe='/')}"
        payload_hash = hashlib.sha256(body).hexdigest()

        headers = {"host": host, "x-amz-date": amz_date, "x-amz-content-sha256": payload_hash}
        if extra:
            for k, v in extra.items():
                headers[k.lower()] = v

        signed_keys = sorted(headers)
        canonical_headers = "".join(f"{k}:{headers[k]}\n" for k in signed_keys)
        signed_headers = ";".join(signed_keys)
        canonical_request = "\n".join([method, canonical_uri, "", canonical_headers, signed_headers, payload_hash])

        scope = f"{date_stamp}/{self.region}/s3/aws4_request"
        string_to_sign = "\n".join([
            "AWS4-HMAC-SHA256",
            amz_date,
            scope,
            hashlib.sha256(canonical_request.encode()).hexdigest(),
        ])

        def sign(k: bytes, msg: str) -> bytes:
            return hmac.new(k, msg.encode(), hashlib.sha256).digest()

        k_date = sign(f"AWS4{self.secret_key}".encode(), date_stamp)
        k_region = sign(k_date, self.region)
        k_service = sign(k_region, "s3")
        k_signing = sign(k_service, "aws4_request")
        signature = hmac.new(k_signing, string_to_sign.encode(), hashlib.sha256).hexdigest()

        headers["authorization"] = (
            f"AWS4-HMAC-SHA256 Credential={self.access_key}/{scope}, "
            f"SignedHeaders={signed_headers}, Signature={signature}"
        )
        headers.pop("host", None)
        return f"{parsed.scheme}://{host}{canonical_uri}", headers

    def put(self, key: str, data: bytes, content_type: str) -> None:
        url, headers = self._sign_headers("PUT", key, data, {"content-type": content_type})
        req = Request(url, data=data, headers=headers, method="PUT")
        try:
            with urlopen(req, timeout=15):
                return
        except (OSError, URLError, HTTPError):
            raise HTTPException(503, "Document storage service is unavailable.") from None

    def read(self, key: str) -> bytes:
        url, headers = self._sign_headers("GET", key, b"")
        req = Request(url, headers=headers, method="GET")
        try:
            with urlopen(req, timeout=15) as resp:
                return resp.read()
        except HTTPError as exc:
            if exc.code == 404:
                raise HTTPException(404, "Document file not found.") from None
            raise HTTPException(503, "Document storage service is unavailable.") from None
        except (OSError, URLError):
            raise HTTPException(503, "Document storage service is unavailable.") from None

    def delete(self, key: str) -> None:
        url, headers = self._sign_headers("DELETE", key, b"")
        req = Request(url, headers=headers, method="DELETE")
        try:
            with urlopen(req, timeout=10):
                return
        except (OSError, URLError, HTTPError):
            pass


class DatabaseDocumentStorage:
    """Durable document storage for the isolated serverless preview."""

    def put(self, key: str, data: bytes, content_type: str) -> None:
        from app.core.db import get_engine

        with get_engine().begin() as conn:
            conn.exec_driver_sql(
                "INSERT INTO web_documents (key, payload) VALUES (%s,%s) "
                "ON CONFLICT (key) DO UPDATE SET payload=excluded.payload",
                (key, data),
            )

    def read(self, key: str) -> bytes:
        from app.core.db import get_engine

        with get_engine().connect() as conn:
            data = conn.exec_driver_sql("SELECT payload FROM web_documents WHERE key=%s", (key,)).scalar()
        if data is None:
            raise HTTPException(404, "Document file not found.")
        return bytes(data)

    def delete(self, key: str) -> None:
        from app.core.db import get_engine

        with get_engine().begin() as conn:
            conn.exec_driver_sql("DELETE FROM web_documents WHERE key=%s", (key,))


def get_document_storage() -> DocumentStorage:
    backend = os.environ.get("DOCUMENT_STORAGE_BACKEND", "").strip().lower()
    bucket = os.environ.get("STORAGE_BUCKET", "").strip()
    if backend == "supabase":
        from app.services.adapters.supabase import Bucket
        return Bucket()
    if backend == "postgres" and registration_mode() == "demo":
        return DatabaseDocumentStorage()
    if backend == "s3" or (not backend and bucket and registration_mode() == "production"):
        endpoint = os.environ.get("STORAGE_ENDPOINT_URL", "").strip()
        access_key = os.environ.get("STORAGE_ACCESS_KEY", "").strip()
        secret_key = os.environ.get("STORAGE_SECRET_KEY", "").strip()
        if not (endpoint and bucket and access_key and secret_key):
            raise RuntimeError("Configure STORAGE_ENDPOINT_URL, STORAGE_BUCKET, STORAGE_ACCESS_KEY, and STORAGE_SECRET_KEY.")
        return S3DocumentStorage(
            endpoint_url=endpoint,
            bucket=bucket,
            access_key=access_key,
            secret_key=secret_key,
            region=os.environ.get("STORAGE_REGION", "us-east-1"),
        )
    return LocalDocumentStorage(upload_dir())

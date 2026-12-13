"""Optional online trade-licence issuer lookup adapter."""

from dataclasses import dataclass
import json
import os
from typing import Protocol
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen


@dataclass(frozen=True)
class IssuerRecord:
    confirmed: bool
    method: str
    summary: str
    registered_name: str | None = None
    expiry_date: str | None = None


class LicenceIssuerAdapter(Protocol):
    def lookup(self, trade_license_no: str, area: str | None) -> IssuerRecord | None: ...


class HttpLicenceIssuerAdapter:
    """Queries a configured municipal/issuer registry API; returns None if unconfigured/unavailable."""

    def __init__(self, endpoint_url: str, api_key: str = "") -> None:
        self.endpoint_url = endpoint_url.strip().rstrip("/")
        self.api_key = api_key.strip()

    def lookup(self, trade_license_no: str, area: str | None) -> IssuerRecord | None:
        if not self.endpoint_url or not trade_license_no.strip():
            return None
        query = urlencode({"license_no": trade_license_no.strip(), "area": (area or "").strip()})
        headers = {"Accept": "application/json"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"
        req = Request(f"{self.endpoint_url}?{query}", headers=headers, method="GET")
        try:
            with urlopen(req, timeout=6) as resp:
                data = json.loads(resp.read().decode("utf-8"))
        except (OSError, URLError, HTTPError, ValueError):
            return None
        if not isinstance(data, dict) or not data.get("supported", True):
            return None
        confirmed = bool(data.get("active") or data.get("confirmed"))
        method = str(data.get("issuer_name") or "Online issuer registry").strip()[:100]
        summary = str(data.get("summary") or ("Active record confirmed" if confirmed else "Licence not active")).strip()[:180]
        return IssuerRecord(
            confirmed=confirmed,
            method=method,
            summary=summary,
            registered_name=data.get("business_name"),
            expiry_date=data.get("expiry_date"),
        )


def get_licence_issuer_adapter() -> LicenceIssuerAdapter:
    return HttpLicenceIssuerAdapter(
        endpoint_url=os.environ.get("LICENCE_ISSUER_URL", ""),
        api_key=os.environ.get("LICENCE_ISSUER_API_KEY", ""),
    )

"""Offline preparation only. No merchant credentials or gateway callbacks required."""
from dataclasses import dataclass, field
from decimal import Decimal, InvalidOperation
from os import getenv
from urllib.parse import urlsplit


@dataclass(frozen=True)
class Sandbox:
    store_id: str
    password: str = field(repr=False)
    callback_base: str

    @classmethod
    def configured(cls):
        merchant, password, url = (getenv("SSLCOMMERZ_" + key, "").strip()
                                   for key in ("STORE_ID", "STORE_PASSWORD", "CALLBACK_BASE"))
        if not merchant or not password or not url:
            return None
        location = urlsplit(url)
        if location.scheme != "https" or not location.hostname or location.username or location.query or location.fragment:
            raise ValueError("Use a public HTTPS callback base")
        return cls(merchant, password, url.rstrip("/"))

    def validation_request(self, validation_id):
        return ("https://sandbox.sslcommerz.com/validator/api/validationserverAPI.php",
                dict(val_id=validation_id, store_id=self.store_id, store_passwd=self.password,
                     v="1", format="json"))


def matches_validation(result, *, validation_id, transaction_id, amount):
    """Check a server validation response only. Never use client redirect fields."""
    try:
        paid = Decimal(str(result["amount"]))
        return bool(validation_id and transaction_id and paid.is_finite() and paid == amount and paid > 0
                    and result["status"] in ("VALID", "VALIDATED")
                    and result["currency"] == "BDT" and str(result["risk_level"]) == "0"
                    and result["val_id"] == validation_id and result["tran_id"] == transaction_id)
    except (InvalidOperation, TypeError, KeyError):
        return False

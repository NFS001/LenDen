"""Config-driven SMS OTP delivery adapters for Bangladesh and Twilio."""

import base64
import json
import os
from typing import Protocol
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from fastapi import HTTPException


class SmsGateway(Protocol):
    def send(self, phone: str, message: str) -> None: ...


class DemoSmsGateway:
    def send(self, phone: str, message: str) -> None:
        return None


class BangladeshHttpSmsGateway:
    """Adapter for Bangladesh HTTP SMS gateways (SSLWireless, Alpha SMS, generic JSON/form)."""

    def __init__(
        self,
        provider_url: str,
        api_key: str,
        sender_id: str = "",
        payload_format: str = "json",
    ) -> None:
        self.provider_url = provider_url.strip()
        self.api_key = api_key.strip()
        self.sender_id = sender_id.strip()
        self.payload_format = payload_format.strip().lower()

    def send(self, phone: str, message: str) -> None:
        if not self.provider_url or not self.api_key:
            raise HTTPException(503, "SMS verification provider is unavailable. Resume registration later.")
        fields = {
            "to": phone,
            "msisdn": phone.lstrip("+"),
            "message": message,
            "sms": message,
        }
        if self.sender_id:
            fields["sender_id"] = self.sender_id
            fields["sid"] = self.sender_id

        if self.payload_format == "form":
            body = urlencode({**fields, "api_key": self.api_key}).encode("utf-8")
            headers = {"Content-Type": "application/x-www-form-urlencoded"}
        else:
            body = json.dumps(fields).encode("utf-8")
            headers = {
                "Content-Type": "application/json",
                "Authorization": f"Bearer {self.api_key}",
            }

        req = Request(self.provider_url, data=body, headers=headers, method="POST")
        try:
            with urlopen(req, timeout=8) as resp:
                if not 200 <= resp.status < 300:
                    raise HTTPException(503, "SMS verification provider is unavailable. Resume registration later.")
        except (OSError, URLError, HTTPError):
            raise HTTPException(503, "SMS verification provider is unavailable. Resume registration later.") from None


class TwilioSmsGateway:
    """Optional Twilio REST SMS driver."""

    def __init__(self, account_sid: str, auth_token: str, from_number: str) -> None:
        self.account_sid = account_sid.strip()
        self.auth_token = auth_token.strip()
        self.from_number = from_number.strip()

    def send(self, phone: str, message: str) -> None:
        if not (self.account_sid and self.auth_token and self.from_number):
            raise HTTPException(503, "SMS verification provider is unavailable. Resume registration later.")
        url = f"https://api.twilio.com/2010-04-01/Accounts/{self.account_sid}/Messages.json"
        creds = base64.b64encode(f"{self.account_sid}:{self.auth_token}".encode()).decode("ascii")
        body = urlencode({"To": phone, "From": self.from_number, "Body": message}).encode("utf-8")
        req = Request(
            url,
            data=body,
            headers={
                "Authorization": f"Basic {creds}",
                "Content-Type": "application/x-www-form-urlencoded",
            },
            method="POST",
        )
        try:
            with urlopen(req, timeout=8) as resp:
                if not 200 <= resp.status < 300:
                    raise HTTPException(503, "SMS verification provider is unavailable. Resume registration later.")
        except (OSError, URLError, HTTPError):
            raise HTTPException(503, "SMS verification provider is unavailable. Resume registration later.") from None


def get_sms_gateway(mode: str) -> SmsGateway:
    if mode == "demo":
        return DemoSmsGateway()
    driver = os.environ.get("SMS_PROVIDER", "bd_http").strip().lower()
    if driver == "twilio":
        return TwilioSmsGateway(
            account_sid=os.environ.get("TWILIO_ACCOUNT_SID", ""),
            auth_token=os.environ.get("TWILIO_AUTH_TOKEN", ""),
            from_number=os.environ.get("TWILIO_FROM_NUMBER", ""),
        )
    return BangladeshHttpSmsGateway(
        provider_url=os.environ.get("SMS_PROVIDER_URL", ""),
        api_key=os.environ.get("SMS_API_KEY", ""),
        sender_id=os.environ.get("SMS_SENDER_ID", ""),
        payload_format=os.environ.get("SMS_PAYLOAD_FORMAT", "json"),
    )

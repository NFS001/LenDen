from datetime import UTC, datetime, time, timedelta
from zoneinfo import ZoneInfo

DHAKA = ZoneInfo("Asia/Dhaka")
CREDIT_DAYS = 14  # Existing Feature 14 terms, fixed at issue time.
PENALTIES = {"late_payment": 10, "supplier_fault": 10, "receipt_denial": 50}
GREEN_MIN = 90
YELLOW_MIN = 60


def now():
    return datetime.now(UTC)


def due_date(issued):
    return issued.astimezone(DHAKA).date() + timedelta(days=CREDIT_DAYS)


def deadline(day):
    return datetime.combine(day, time.max, DHAKA).astimezone(UTC)

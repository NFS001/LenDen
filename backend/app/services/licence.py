"""Read submitted trade licences locally via Bangla+English OCR and extract review signals."""

from dataclasses import dataclass
from datetime import date, datetime
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory

_BANGLA_DIGITS = str.maketrans("০১২৩৪৫৬৭৮৯", "0123456789")


@dataclass(frozen=True)
class LicenceOcrResult:
    status: str
    fields: dict


def _normalize(value: str) -> str:
    return re.sub(r"[\s\-/.]", "", value.casefold().translate(_BANGLA_DIGITS))


def _extract_after_label(text: str, patterns: tuple[str, ...]) -> str | None:
    for pattern in patterns:
        match = re.search(pattern, text, flags=re.IGNORECASE | re.MULTILINE)
        if match:
            value = re.sub(r"\s+", " ", match.group(1)).strip(" :-\t")
            if value:
                return value[:140]
    return None


def _parse_date(raw: str | None) -> date | None:
    if not raw:
        return None
    cleaned = raw.translate(_BANGLA_DIGITS).strip()
    for fmt in ("%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y", "%Y/%m/%d", "%d.%m.%Y"):
        try:
            return datetime.strptime(cleaned, fmt).date()
        except ValueError:
            continue
    return None


def parse_licence_fields(text: str, expected: str) -> LicenceOcrResult:
    normalized_text = _normalize(text)
    licence_norm = _normalize(expected)
    matched = bool(licence_norm and licence_norm in normalized_text)

    licence_no = _extract_after_label(
        text,
        (
            r"(?:trade\s*licen[cs]e\s*(?:no|number)?|licen[cs]e\s*(?:no|number)?)\s*[:\-]\s*([^\r\n]+)",
            r"(?:ট্রেড\s*লাইসেন্স\s*(?:নং|নম্বর)?|লাইসেন্স\s*(?:নং|নম্বর)?)\s*[:\-]\s*([^\r\n]+)",
        ),
    )
    business_name = _extract_after_label(
        text,
        (
            r"(?:business\s*name|shop\s*name|firm\s*name|name\s*of\s*business)\s*[:\-]\s*([^\r\n]+)",
            r"(?:প্রতিষ্ঠানের\s*নাম|ব্যবসা\s*প্রতিষ্ঠানের\s*নাম)\s*[:\-]\s*([^\r\n]+)",
        ),
    )
    owner_name = _extract_after_label(
        text,
        (
            r"(?:proprietor(?:\s*name)?|owner(?:\s*name)?)\s*[:\-]\s*([^\r\n]+)",
            r"(?:মালিকের\s*নাম|প্রোপ্রাইটরের\s*নাম)\s*[:\-]\s*([^\r\n]+)",
        ),
    )
    raw_expiry = _extract_after_label(
        text,
        (
            r"(?:valid\s*(?:up\s*to|until|till)|expiry\s*date|expires\s*on)\s*[:\-]\s*([0-9০-৯./-]+)",
            r"(?:মেয়াদ|মেয়াদ\s*উত্তীর্ণের\s*তারিখ)\s*[:\-]\s*([0-9০-৯./-]+)",
        ),
    )
    parsed_expiry = _parse_date(raw_expiry)
    expired = (parsed_expiry < date.today()) if parsed_expiry else None

    fields = {
        "licence_no": licence_no,
        "business_name": business_name,
        "owner_name": owner_name,
        "expiry_date": parsed_expiry.isoformat() if parsed_expiry else raw_expiry,
        "expired": expired,
    }
    return LicenceOcrResult(
        status="submitted_number_found" if matched else "manual_review",
        fields=fields,
    )


def analyze_licence_bytes(data: bytes, ext: str, expected: str) -> LicenceOcrResult:
    try:
        with TemporaryDirectory() as directory:
            temp_dir = Path(directory)
            source = temp_dir / f"upload{ext}"
            source.write_bytes(data)
            image = source
            if ext == ".pdf":
                prefix = temp_dir / "licence"
                subprocess.run(
                    [
                        "pdftoppm", "-f", "1", "-l", "1", "-scale-to", "1800",
                        "-png", "-singlefile", str(source), str(prefix),
                    ],
                    check=True,
                    timeout=12,
                    capture_output=True,
                )
                image = prefix.with_suffix(".png")
            capture = subprocess.run(
                ["tesseract", str(image), "stdout", "-l", "ben+eng"],
                check=True,
                timeout=15,
                capture_output=True,
            )
        return parse_licence_fields(capture.stdout.decode("utf-8", errors="replace"), expected)
    except (OSError, subprocess.SubprocessError):
        return LicenceOcrResult(status="unavailable", fields={})


def read_licence(path: Path, expected: str) -> str:
    """Backward-compatible wrapper reading a licence file from disk."""
    try:
        data = path.read_bytes()
    except OSError:
        return "unavailable"
    return analyze_licence_bytes(data, path.suffix.lower(), expected).status

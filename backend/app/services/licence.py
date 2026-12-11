"""Read submitted trade licences locally. The issuer still confirms validity."""
import re
import subprocess
from tempfile import TemporaryDirectory
from pathlib import Path


def read_licence(path: Path, expected: str) -> str:
    try:
        with TemporaryDirectory() as directory:
            image = path
            if path.suffix == ".pdf":
                prefix = Path(directory) / "licence"
                subprocess.run(["pdftoppm", "-f", "1", "-l", "1", "-scale-to", "1800", "-png",
                                "-singlefile", str(path), str(prefix)], check=True, timeout=12,
                               capture_output=True)
                image = prefix.with_suffix(".png")
            capture = subprocess.run(["tesseract", str(image), "stdout", "-l", "ben+eng"],
                                     check=True, timeout=15, capture_output=True)

        def normalize(value):
            return re.sub(r"[\s\-/.]", "", value.casefold().translate(str.maketrans("০১২৩৪৫৬৭৮৯", "0123456789")))
        licence = normalize(expected)
        if licence and licence in normalize(capture.stdout.decode("utf-8", errors="replace")):
            return "submitted_number_found"
        return "manual_review"
    except (OSError, subprocess.SubprocessError):
        return "unavailable"

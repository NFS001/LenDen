"""Re-encode uploaded profile images without keeping originals or metadata."""
from base64 import b64decode
from binascii import Error
from io import BytesIO

from app.services.adapters.supabase import save_photo, photo64
from fastapi import HTTPException
from PIL import Image, ImageOps

MAX_BYTES = 5 * 1024 * 1024


def thumbnail(photo: str | None):
    if not photo:
        return None
    if len(photo) > 7_000_000:
        raise HTTPException(413, "Choose an image up to 5 MB.")
    try:
        raw = b64decode(photo, validate=True)
        if len(raw) > MAX_BYTES:
            raise HTTPException(413, "Choose an image up to 5 MB.")
        with Image.open(BytesIO(raw), formats=["JPEG", "PNG", "WEBP"]) as source:
            if source.width * source.height > 20_000_000 or getattr(source, "is_animated", False):
                raise ValueError()
            source.thumbnail((640,640))
            oriented = ImageOps.exif_transpose(source).convert("RGBA")
            rgb = Image.new("RGB", oriented.size, "#fbf8ef")
            rgb.paste(oriented, mask=oriented.getchannel("A"))
            output = BytesIO()
            ImageOps.fit(rgb, (256,256), method=Image.Resampling.LANCZOS).save(output, "JPEG", quality=87)
            return save_photo(output.getvalue())
    except (Error, ValueError, OSError, SyntaxError, Image.DecompressionBombError):
        raise HTTPException(422, "Choose a valid still JPEG, PNG or WebP image up to 20 megapixels.") from None


def profile(account, response):
    response.headers["Cache-Control"] = "private, no-store"
    return {"name": getattr(account, "owner_name", None) or account.name,
            "business": account.name if hasattr(account, "owner_name") else None,
            "photo": photo64(account.profile_photo) if account.profile_photo else None}

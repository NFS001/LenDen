"""User-triggered public place lookup for the single-worker demo."""
from functools import lru_cache
import json
import math
import os
from threading import Lock
from time import monotonic
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from fastapi import HTTPException

_lock = Lock()
_next_lookup = 0.0


@lru_cache(maxsize=128)
def _lookup(query: str):
    global _next_lookup
    # One upstream request per second. Never queue keystrokes or forward user headers.
    with _lock:
        if monotonic() < _next_lookup:
            raise HTTPException(429, "Please wait before searching again.")
        _next_lookup = monotonic() + 1.1
    base = os.getenv("LENDEN_PLACE_SEARCH_URL", "https://nominatim.openstreetmap.org/search")
    params = urlencode({"q": query, "format": "jsonv2", "countrycodes": "bd", "limit": 5})
    request = Request(f"{base}?{params}", headers={"User-Agent": "LenDen-BD-Prototype/1.0 (shop entrance picker)"})
    with urlopen(request, timeout=5) as response:
        results = json.loads(response.read(100_000))
    places = []
    for row in results[:5]:
        lat, lng = float(row["lat"]), float(row["lon"])
        if math.isfinite(lat) and math.isfinite(lng) and -90 <= lat <= 90 and -180 <= lng <= 180:
            places.append({"label": str(row["display_name"]), "latitude": lat, "longitude": lng})
    return places


def find_places(q: str):
    query = " ".join(q.split()).casefold()
    if len(query) < 3:
        raise HTTPException(422, "Enter a place name.")
    try:
        return _lookup(query)
    except (OSError, ValueError, KeyError, TypeError) as exc:
        raise HTTPException(503, "Place search unavailable. Choose a pin on the map.") from exc

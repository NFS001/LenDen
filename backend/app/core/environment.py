import os


def registration_mode() -> str:
    mode = os.environ.get("LENDEN_ENV", "production")
    if mode not in {"production", "demo"}:
        raise RuntimeError("LENDEN_ENV must be production or demo.")
    return mode

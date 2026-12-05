"""One password, from ADMIN_PASSWORD, a signed session cookie, and the cross-site request check."""

import hashlib
import hmac
import time
from urllib.parse import urlsplit

from fastapi import Request

from . import config

# Deployed apps are served over HTTPS, where the __Host- prefix makes the browser refuse the cookie
# unless it is Secure, set for Path=/ and bound to this exact host (no Domain).
COOKIE_NAME = "__Host-archiver_session" if config.DEPLOYMENT_ID else "archiver_session"
SESSION_SECONDS = 30 * 24 * 3600


def _signature(issued: int) -> str:
    # Keyed with the password, so changing ADMIN_PASSWORD signs everyone out.
    key = hashlib.sha256(f"page-archiver:{config.ADMIN_PASSWORD}".encode()).digest()
    return hmac.new(key, str(issued).encode(), hashlib.sha256).hexdigest()


def password_matches(candidate: str) -> bool:
    if not config.ADMIN_PASSWORD:
        return False
    return hmac.compare_digest(candidate.encode(), config.ADMIN_PASSWORD.encode())


def new_session() -> str:
    issued = int(time.time())
    return f"{issued}.{_signature(issued)}"


def signed_in(request: Request) -> bool:
    """True for a session this server signed less than 30 days ago."""
    if not config.ADMIN_PASSWORD:
        return False
    issued, _, signature = request.cookies.get(COOKIE_NAME, "").partition(".")
    if not issued.isdigit():
        return False
    age = time.time() - int(issued)
    if age < -60 or age > SESSION_SECONDS:
        return False
    return hmac.compare_digest(signature, _signature(int(issued)))


def cross_site(request: Request) -> bool:
    """True for a request another site made the browser send.

    Every app on *.gigadrive.app shares that parent domain, so another app there counts as the
    same site and SameSite=Lax cookies alone would still reach this one.
    """
    fetch_site = request.headers.get("sec-fetch-site")
    if fetch_site is not None and fetch_site != "same-origin":
        return True
    origin = request.headers.get("origin")
    if origin is None:
        return False
    host = request.headers.get("x-forwarded-host") or request.headers.get("host", "")
    return urlsplit(origin).netloc.lower() != host.split(",")[0].strip().lower()

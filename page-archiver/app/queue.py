"""The archive queue: verifying push deliveries, and sending a run with the Function's credential.

There is no Python SDK, so this follows the steps in the docs: the signature check from
"Verify a signature without the SDK", and the token exchange and send from the REST examples.
"""

import hashlib
import hmac
import threading
import time

import httpx

from . import config

SIGNATURE_TOLERANCE_MS = 5 * 60 * 1000


def verify_signature(headers: dict[str, str], body: bytes) -> bool:
    """True when the delivery was signed with this environment's secret in the last five minutes."""
    if not config.QUEUE_SIGNING_SECRET:
        return False
    fields = dict(
        part.split("=", 1) for part in headers.get("x-gigadrive-queue-signature", "").split(",") if "=" in part
    )
    timestamp, signature = fields.get("t", ""), fields.get("v1", "")
    if not timestamp.isdigit() or abs(time.time() * 1000 - int(timestamp)) > SIGNATURE_TOLERANCE_MS:
        return False
    payload = ".".join(
        [
            timestamp,
            headers.get("x-gigadrive-queue-name", ""),
            headers.get("x-gigadrive-queue-message-id", ""),
            headers.get("x-gigadrive-queue-attempt", ""),
            hashlib.sha256(body).hexdigest(),
        ]
    )
    expected = hmac.new(config.QUEUE_SIGNING_SECRET.encode(), payload.encode(), hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, signature)


class QueueError(Exception):
    """A message could not be sent."""


_token_lock = threading.Lock()
_token: dict[str, float | str] = {"value": "", "expires": 0.0}


def access_token() -> str:
    """A token for the Function's own credential, reused until 30 seconds before it expires."""
    with _token_lock:
        if _token["value"] and time.time() < float(_token["expires"]) - 30:
            return str(_token["value"])
        response = httpx.post(
            f"{config.API_BASE_URL}/oauth2/token",
            auth=(config.CLIENT_ID, config.CLIENT_SECRET),
            data={"grant_type": "client_credentials"},
            timeout=15,
        )
        if response.status_code != 200:
            raise QueueError(f"The token request answered {response.status_code}.")
        body = response.json()
        _token["value"] = body["access_token"]
        _token["expires"] = time.time() + float(body.get("expires_in", 300))
        return str(_token["value"])


def send(payload: dict, deduplication_key: str) -> bool:
    """Send one message to the archive queue. Returns False when it repeated a recent send."""
    response = httpx.post(
        f"{config.API_BASE_URL}/applications/{config.APPLICATION_ID}/queues/{config.QUEUE_NAME}/messages",
        headers={"Authorization": f"Bearer {access_token()}"},
        # The environment comes from the Function's credential, so the body does not name it.
        json={"json": payload, "deduplicationKey": deduplication_key, "autoCreate": False},
        timeout=15,
    )
    if response.status_code != 201:
        raise QueueError(f"The queue answered {response.status_code}: {response.text[:200]}")
    return not response.json().get("deduplicated", False)

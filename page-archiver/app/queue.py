"""The archive queue: verifying push deliveries, and sending one message per page.

There is no Python SDK, so this follows the steps in the docs: the signature check from
"Verify a signature without the SDK", and the REST send with the Function's own credential.
"""

import hashlib
import hmac
import time

from . import api, config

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
    """Messages could not be sent."""


def send_pages(page_ids: list[str], day: str, deduplication_suffix: str = "") -> int:
    """Queue one message per page to archive it as `day`. Returns how many were new.

    Each message carries the page as its ordering group, so two runs of one page never overlap,
    and a deduplication key, so the same page and day is queued once however often it is asked.
    """
    messages = [
        {
            "json": {"kind": "page", "page": page_id, "day": day},
            "groupKey": page_id,
            "deduplicationKey": f"page:{page_id}:{day}{deduplication_suffix}",
        }
        for page_id in page_ids
    ]
    queued = 0
    for start in range(0, len(messages), 100):  # At most 100 messages per request.
        try:
            response = api.call(
                "POST",
                f"queues/{config.QUEUE_NAME}/messages",
                json={"messages": messages[start : start + 100], "autoCreate": False},
            )
        except api.ApiError as error:
            raise QueueError(str(error)) from error
        if response.status_code != 201:
            raise QueueError(f"The queue answered {response.status_code}: {response.text[:200]}")
        for result in response.json()["results"]:
            if result.get("messageId") is None:
                raise QueueError(f"A message was refused: {result.get('error')}")
            queued += 0 if result.get("deduplicated") else 1
    return queued

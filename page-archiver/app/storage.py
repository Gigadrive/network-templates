"""The archive bucket, through the File Storage REST API and the Function's own credential.

Layout of the bucket:

    pages.json                          the watched pages
    index/<page id>.json                one entry per archived day, oldest first
    archive/<page id>/<day>/page.<ext>  the page exactly as the server sent it
    archive/<page id>/<day>/text.txt    the readable text, used for the change summary

A write is an upload session plus one tus PATCH with the bytes. A read lists the key to find the
object and its SHA-256, mints a short signed URL for it, and downloads it.
"""

import hashlib
import json
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from typing import Any

import httpx

from . import api, config

OBJECTS = f"storage/buckets/{config.BUCKET}/objects"


class StorageError(Exception):
    """The bucket could not be read or written."""


def _check(response: httpx.Response, what: str) -> dict:
    if response.status_code >= 400:
        detail = response.text[:200].strip()
        raise StorageError(f"Could not {what}: the API answered {response.status_code} {detail}")
    return response.json()


def list_objects(prefix: str) -> list[dict]:
    """Every live object whose key starts with `prefix`, following the pages."""
    items: list[dict] = []
    cursor = None
    while True:
        params = {"prefix": prefix, "limit": 1000}
        if cursor:
            params["cursor"] = cursor
        try:
            page = _check(api.call("GET", OBJECTS, params=params), f"list {prefix}")
        except api.ApiError as error:
            raise StorageError(str(error)) from error
        items += page["items"]
        cursor = page.get("nextCursor")
        if not cursor:
            return items


def _download(item: dict) -> bytes:
    """The object's bytes, through a signed URL that lives for one minute."""
    if item.get("contentLength") == 0:
        return b""
    try:
        access = _check(
            api.call("GET", f"{OBJECTS}/{item['id']}/access-url", params={"expiresInSeconds": 60}),
            f"read {item['key']}",
        )
        # The delivery edge caches a key's lookup for a few seconds, so right after a key is
        # replaced it can still answer with the old bytes. The listed SHA-256 says which bytes are
        # current; wait for them.
        for attempt in range(6):
            response = api.http.get(access["url"])
            if response.status_code == 200:
                body = response.content
                expected = item.get("checksumSha256")
                if not expected or hashlib.sha256(body).hexdigest() == expected:
                    return body
            time.sleep(1.0)
    except (api.ApiError, httpx.HTTPError) as error:
        raise StorageError(f"Could not read {item['key']}: {error}") from error
    raise StorageError(f"Could not read the current version of {item['key']}.")


# Small objects this process has read, by key, with their SHA-256. A read still lists the key, which
# is always current, but skips the download when the listed digest matches the copy kept here.
_recent: dict[str, tuple[str, bytes]] = {}
_recent_lock = threading.Lock()


def _read(item: dict) -> bytes:
    with _recent_lock:
        cached = _recent.get(item["key"])
    if cached and cached[0] == item.get("checksumSha256"):
        return cached[1]
    body = _download(item)
    if item.get("checksumSha256") and len(body) <= 256 * 1024:
        with _recent_lock:
            if len(_recent) >= 200:
                _recent.pop(next(iter(_recent)))
            _recent[item["key"]] = (item["checksumSha256"], body)
    return body


def get_bytes(key: str) -> bytes | None:
    """The object's body, or None when the key holds nothing."""
    item = next((item for item in list_objects(key) if item["key"] == key), None)
    return None if item is None else _read(item)


def put_bytes(key: str, body: bytes, content_type: str) -> None:
    """Store `body` under `key`, replacing what the key held."""
    try:
        created = _check(
            api.call(
                "POST",
                f"storage/buckets/{config.BUCKET}/uploads",
                json={
                    "key": key,
                    "contentType": content_type,
                    "contentLength": len(body),
                    "checksumSha256": hashlib.sha256(body).hexdigest(),
                },
            ),
            f"start the upload of {key}",
        )
        upload = created.get("upload")
        if upload is None:  # An empty file is stored by the create call itself.
            return
        response = api.http.patch(
            upload["url"],
            content=body,
            headers={
                **upload["headers"],
                "Upload-Offset": "0",
                "Content-Type": "application/offset+octet-stream",
            },
        )
    except (api.ApiError, httpx.HTTPError) as error:
        raise StorageError(f"Could not write {key}: {error}") from error
    if response.status_code != 204:
        raise StorageError(f"Could not write {key}: the upload answered {response.status_code}")


def get_json(key: str, default: Any) -> Any:
    found = get_bytes(key)
    if found is None:
        return default
    try:
        return json.loads(found)
    except ValueError as error:
        raise StorageError(f"{key} does not hold valid JSON") from error


def put_json(key: str, value: Any) -> None:
    put_bytes(key, json.dumps(value, indent=1).encode(), "application/json")


# Watched pages ----------------------------------------------------------------------------------


def load_pages() -> list[dict]:
    return get_json("pages.json", {"pages": []})["pages"]


def save_pages(pages: list[dict]) -> None:
    put_json("pages.json", {"pages": pages})


# Archived days ----------------------------------------------------------------------------------


def day_prefix(page_id: str, day: str) -> str:
    return f"archive/{page_id}/{day}/"


def load_index(page_id: str) -> list[dict]:
    return get_json(f"index/{page_id}.json", {"days": []})["days"]


def save_index(page_id: str, days: list[dict]) -> None:
    put_json(f"index/{page_id}.json", {"days": sorted(days, key=lambda entry: entry["day"])})


def load_indexes(page_ids: list[str]) -> dict[str, list[dict]]:
    """Every page's index: one listing, then the downloads in parallel."""
    if not page_ids:
        return {}
    items = {item["key"]: item for item in list_objects("index/")}
    wanted = [items.get(f"index/{page_id}.json") for page_id in page_ids]

    def read(item: dict | None) -> list[dict]:
        return json.loads(_read(item))["days"] if item else []

    with ThreadPoolExecutor(max_workers=8) as pool:
        return dict(zip(page_ids, pool.map(read, wanted)))

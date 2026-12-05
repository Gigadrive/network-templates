"""The archive bucket, reached with boto3 over the S3-compatible endpoint.

Layout of the bucket:

    pages.json                          the watched pages
    runs/latest.json                    what the last run did
    archive/<page id>/index.json        one entry per archived day, oldest first
    archive/<page id>/<day>/page.<ext>  the page exactly as the server sent it
    archive/<page id>/<day>/text.txt    the readable text, used for the change summary
"""

import json
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from typing import Any

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError

from . import config


class StorageError(Exception):
    """The bucket could not be read or written."""


@lru_cache(maxsize=1)
def client():
    return boto3.client(
        "s3",
        endpoint_url=config.S3_ENDPOINT,
        region_name="us-east-1",
        aws_access_key_id=config.S3_ACCESS_KEY_ID,
        aws_secret_access_key=config.S3_SECRET_ACCESS_KEY,
        config=Config(
            signature_version="s3v4",
            s3={"addressing_style": "path"},
            retries={"max_attempts": 4, "mode": "standard"},
            connect_timeout=10,
            read_timeout=30,
            # Send checksums only where S3 requires them, which keeps every request a plain PUT.
            request_checksum_calculation="when_required",
            response_checksum_validation="when_required",
        ),
    )


def get_bytes(key: str) -> tuple[bytes, str] | None:
    """The object's body and content type, or None when the key holds nothing."""
    try:
        response = client().get_object(Bucket=config.BUCKET, Key=key)
    except ClientError as error:
        if error.response.get("Error", {}).get("Code") in ("NoSuchKey", "404"):
            return None
        raise StorageError(f"Could not read {key}: {error}") from error
    except BotoCoreError as error:
        raise StorageError(f"Could not read {key}: {error}") from error
    return response["Body"].read(), response.get("ContentType", "application/octet-stream")


def put_bytes(key: str, body: bytes, content_type: str) -> None:
    try:
        client().put_object(Bucket=config.BUCKET, Key=key, Body=body, ContentType=content_type)
    except (ClientError, BotoCoreError) as error:
        raise StorageError(f"Could not write {key}: {error}") from error


def get_json(key: str, default: Any) -> Any:
    found = get_bytes(key)
    if found is None:
        return default
    try:
        return json.loads(found[0])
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
    return get_json(f"archive/{page_id}/index.json", {"days": []})["days"]


def save_index(page_id: str, days: list[dict]) -> None:
    put_json(f"archive/{page_id}/index.json", {"days": sorted(days, key=lambda entry: entry["day"])})


def load_indexes(page_ids: list[str]) -> dict[str, list[dict]]:
    """Every page's index, read in parallel so the overview stays quick with 50 pages."""
    if not page_ids:
        return {}
    with ThreadPoolExecutor(max_workers=8) as pool:
        return dict(zip(page_ids, pool.map(load_index, page_ids)))

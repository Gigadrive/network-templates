"""Settings read from the environment, and the limits the archiver keeps."""

import os

# Your variables. Set them per environment after the first deploy (see the README).
ADMIN_PASSWORD = os.environ.get("ADMIN_PASSWORD", "")
S3_ACCESS_KEY_ID = os.environ.get("S3_ACCESS_KEY_ID", "")
S3_SECRET_ACCESS_KEY = os.environ.get("S3_SECRET_ACCESS_KEY", "")

# Injected by Gigadrive Network into every deployed Function. Locally, only the bucket slug is set,
# in .env, and the rest stay empty.
BUCKET = os.environ.get("GIGADRIVE_STORAGE_ARCHIVE_SLUG", "")
DEPLOYMENT_ID = os.environ.get("GIGADRIVE_DEPLOYMENT_ID", "")
APPLICATION_ID = os.environ.get("GIGADRIVE_APPLICATION_ID", "")
CLIENT_ID = os.environ.get("GIGADRIVE_CLIENT_ID", "")
CLIENT_SECRET = os.environ.get("GIGADRIVE_CLIENT_SECRET", "")
API_BASE_URL = os.environ.get("GIGADRIVE_API_BASE_URL") or "https://api.gigadrive.network"
QUEUE_SIGNING_SECRET = os.environ.get("GIGADRIVE_QUEUE_SIGNING_SECRET", "")

S3_ENDPOINT = "https://s3.gigadrive.network"

# The queue declared in gigadrive.yaml.
QUEUE_NAME = "archive"

# Limits. A run fetches at most MAX_PAGES pages, FETCH_WORKERS at a time, and gives each one
# FETCH_TIMEOUT seconds, so the longest run is about 50 / 5 * 30 = 300 seconds plus the writes.
# The queue's visibility timeout (10 minutes) sits above that, and max_duration (15 minutes) above
# the visibility timeout.
MAX_PAGES = 50
MAX_PAGE_BYTES = 5 * 1024 * 1024
MAX_REDIRECTS = 5
FETCH_TIMEOUT = 30.0
FETCH_WORKERS = 5
USER_AGENT = "Mozilla/5.0 (compatible; PageArchiver/1.0; +https://github.com/Gigadrive/network-templates)"


def storage_configured() -> bool:
    return bool(BUCKET and S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY)


def missing_storage_settings() -> list[str]:
    missing = []
    if not BUCKET:
        missing.append("GIGADRIVE_STORAGE_ARCHIVE_SLUG")
    if not S3_ACCESS_KEY_ID:
        missing.append("S3_ACCESS_KEY_ID")
    if not S3_SECRET_ACCESS_KEY:
        missing.append("S3_SECRET_ACCESS_KEY")
    return missing

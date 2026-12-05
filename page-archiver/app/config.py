"""Settings read from the environment, and the limits the archiver keeps."""

import os

# Your variable. Set it per environment after the first deploy (see the README).
ADMIN_PASSWORD = os.environ.get("ADMIN_PASSWORD", "")

# Injected by Gigadrive Network into every deployed Function. On your machine, .env sets the first
# three from an API key, and STORAGE_ENVIRONMENT names the environment whose bucket to use.
CLIENT_ID = os.environ.get("GIGADRIVE_CLIENT_ID", "")
CLIENT_SECRET = os.environ.get("GIGADRIVE_CLIENT_SECRET", "")
APPLICATION_ID = os.environ.get("GIGADRIVE_APPLICATION_ID", "")
STORAGE_ENVIRONMENT = os.environ.get("STORAGE_ENVIRONMENT", "")
DEPLOYMENT_ID = os.environ.get("GIGADRIVE_DEPLOYMENT_ID", "")
API_BASE_URL = (os.environ.get("GIGADRIVE_API_BASE_URL") or "https://api.gigadrive.network").rstrip("/")
QUEUE_SIGNING_SECRET = os.environ.get("GIGADRIVE_QUEUE_SIGNING_SECRET", "")

# The bucket and the queue declared in gigadrive.yaml.
BUCKET = "archive"
QUEUE_NAME = "archive"

# Limits. Each queue delivery archives one page and must answer within the queue's visibility
# timeout (25 seconds) minus one. FETCH_TIMEOUT covers the whole fetch: the lookup, connecting, and
# every redirect. That leaves about 14 seconds for the bucket, which usually takes 5 to 8.
MAX_PAGES = 50
MAX_PAGE_BYTES = 5 * 1024 * 1024
MAX_REDIRECTS = 5
FETCH_TIMEOUT = 10.0
USER_AGENT = "Mozilla/5.0 (compatible; PageArchiver/1.0; +https://github.com/Gigadrive/network-templates)"


def missing_storage_settings() -> list[str]:
    """Settings the app needs to reach its bucket. A deployed Function always has all three."""
    names = {
        "GIGADRIVE_CLIENT_ID": CLIENT_ID,
        "GIGADRIVE_CLIENT_SECRET": CLIENT_SECRET,
        "GIGADRIVE_APPLICATION_ID": APPLICATION_ID,
    }
    return [name for name, value in names.items() if not value]


def storage_configured() -> bool:
    return not missing_storage_settings()

"""Fetching pages, extracting their text, and the archive run itself."""

import difflib
import hashlib
import ipaddress
import re
import socket
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import datetime, timezone
from html.parser import HTMLParser
from urllib.parse import urljoin, urlsplit, urlunsplit

import httpx

from . import config, storage

# Content types worth archiving, and the file extension each copy is stored with.
ARCHIVABLE_TYPES = {
    "text/html": "html",
    "application/xhtml+xml": "html",
    "text/plain": "txt",
    "text/markdown": "txt",
    "application/json": "json",
    "application/xml": "xml",
    "text/xml": "xml",
    "application/rss+xml": "xml",
    "application/atom+xml": "xml",
}


class InvalidUrl(ValueError):
    """An address the archiver refuses to store or fetch."""


class FetchError(Exception):
    """A page that could not be archived. The message is shown to the user."""


def page_id_for(url: str) -> str:
    return hashlib.sha256(url.encode()).hexdigest()[:12]


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


# Validation -------------------------------------------------------------------------------------


def normalize_url(raw: str) -> str:
    """Check an address typed into the form and return it in one canonical spelling."""
    raw = raw.strip()
    if not raw:
        raise InvalidUrl("Enter the address of a page.")
    if len(raw) > 2000:
        raise InvalidUrl("That address is longer than 2,000 characters.")
    if "://" not in raw:
        raw = f"https://{raw}"
    try:
        parts = urlsplit(raw)
        port = parts.port
    except ValueError as error:
        raise InvalidUrl("That is not a valid web address.") from error
    if parts.scheme not in ("http", "https"):
        raise InvalidUrl("Use an address that starts with http:// or https://.")
    if parts.username or parts.password:
        raise InvalidUrl("Remove the user name and password from the address.")
    host = (parts.hostname or "").rstrip(".")
    if not host:
        raise InvalidUrl("That address has no host name.")
    try:
        literal = ipaddress.ip_address(host)
    except ValueError:
        literal = None
    if literal is not None and not literal.is_global:
        raise InvalidUrl("Private and local network addresses cannot be archived.")
    if literal is None and ("." not in host or host.endswith((".localhost", ".local", ".internal"))):
        raise InvalidUrl("Use a public host name, such as example.com.")
    netloc = host if port is None else f"{host}:{port}"
    if ":" in host:
        netloc = f"[{host}]" if port is None else f"[{host}]:{port}"
    return urlunsplit((parts.scheme, netloc, parts.path or "/", parts.query, ""))


def ensure_public_host(url: str) -> None:
    """Refuse a host whose name resolves to a private or local address."""
    parts = urlsplit(url)
    port = parts.port or (443 if parts.scheme == "https" else 80)
    try:
        addresses = socket.getaddrinfo(parts.hostname, port, proto=socket.IPPROTO_TCP)
    except socket.gaierror as error:
        raise FetchError(f"The host name {parts.hostname} does not resolve.") from error
    for *_, sockaddr in addresses:
        if not ipaddress.ip_address(sockaddr[0].split("%")[0]).is_global:
            raise FetchError(f"{parts.hostname} points at a private network address.")


# Fetching ---------------------------------------------------------------------------------------


@dataclass
class Fetched:
    final_url: str
    status: int
    content_type: str
    charset: str | None
    body: bytes


def fetch(url: str) -> Fetched:
    """GET a page, following up to five redirects, and refuse anything over the size limit."""
    deadline = time.monotonic() + config.FETCH_TIMEOUT
    headers = {
        "User-Agent": config.USER_AGENT,
        "Accept": "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5",
    }
    timeout = httpx.Timeout(config.FETCH_TIMEOUT, connect=10.0)
    with httpx.Client(headers=headers, timeout=timeout, follow_redirects=False) as http:
        for _ in range(config.MAX_REDIRECTS + 1):
            ensure_public_host(url)
            try:
                with http.stream("GET", url) as response:
                    if response.is_redirect:
                        location = response.headers.get("location", "")
                        try:
                            url = normalize_url(urljoin(url, location))
                        except InvalidUrl as error:
                            raise FetchError(f"Redirected to an address that cannot be archived: {error}") from error
                        continue
                    if response.status_code >= 400:
                        raise FetchError(f"The server answered {response.status_code}.")
                    media_type = response.headers.get("content-type", "text/html").split(";")[0].strip().lower()
                    if media_type not in ARCHIVABLE_TYPES:
                        raise FetchError(f"Not a web page: the server sent {media_type}.")
                    declared = response.headers.get("content-length", "")
                    if declared.isdigit() and int(declared) > config.MAX_PAGE_BYTES:
                        raise FetchError("The page is larger than 5 MB.")
                    chunks: list[bytes] = []
                    received = 0
                    for chunk in response.iter_bytes():
                        received += len(chunk)
                        if received > config.MAX_PAGE_BYTES:
                            raise FetchError("The page is larger than 5 MB.")
                        if time.monotonic() > deadline:
                            raise FetchError("The page took longer than 30 seconds to download.")
                        chunks.append(chunk)
                    return Fetched(
                        final_url=url,
                        status=response.status_code,
                        content_type=media_type,
                        charset=response.charset_encoding,
                        body=b"".join(chunks),
                    )
            except httpx.TimeoutException as error:
                raise FetchError("The server did not answer within 30 seconds.") from error
            except httpx.HTTPError as error:
                raise FetchError(f"The request failed: {error.__class__.__name__}.") from error
    raise FetchError("The page redirected more than five times.")


# Text extraction --------------------------------------------------------------------------------

META_CHARSET = re.compile(rb"""<meta[^>]+charset=["']?([\w-]+)""", re.IGNORECASE)
BLOCK_TAGS = {
    "address", "article", "aside", "blockquote", "br", "dd", "div", "dl", "dt", "figcaption",
    "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "li", "main", "nav",
    "ol", "p", "pre", "section", "table", "td", "th", "tr", "ul",
}
SKIPPED_TAGS = {"script", "style", "noscript", "template", "svg", "head"}


class TextExtractor(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []
        self.title = ""
        self.skip_depth = 0
        self.in_title = False

    def handle_starttag(self, tag: str, attrs) -> None:
        if tag == "title":
            self.in_title = True
        elif tag in SKIPPED_TAGS:
            self.skip_depth += 1
        elif tag in BLOCK_TAGS:
            self.parts.append("\n")

    def handle_endtag(self, tag: str) -> None:
        if tag == "title":
            self.in_title = False
        elif tag in SKIPPED_TAGS:
            self.skip_depth = max(0, self.skip_depth - 1)
        elif tag in BLOCK_TAGS:
            self.parts.append("\n")

    def handle_data(self, data: str) -> None:
        if self.in_title:
            self.title += data
        elif not self.skip_depth:
            self.parts.append(data)


def decode(fetched: Fetched) -> str:
    charset = fetched.charset
    if not charset:
        found = META_CHARSET.search(fetched.body[:4096])
        charset = found.group(1).decode() if found else "utf-8"
    try:
        return fetched.body.decode(charset, errors="replace")
    except LookupError:
        return fetched.body.decode("utf-8", errors="replace")


def extract_text(fetched: Fetched) -> tuple[str, str]:
    """The readable text of a page, one paragraph per line, and its title."""
    source = decode(fetched)
    if ARCHIVABLE_TYPES[fetched.content_type] != "html":
        return source, ""
    parser = TextExtractor()
    parser.feed(source)
    parser.close()
    lines = (" ".join(line.split()) for line in "".join(parser.parts).splitlines())
    return "\n".join(line for line in lines if line), " ".join(parser.title.split())


def count_changes(before: str, after: str) -> tuple[int, int]:
    """Lines added and removed between two text extracts."""
    added = removed = 0
    for line in difflib.unified_diff(before.splitlines(), after.splitlines(), lineterm="", n=0):
        if line.startswith("+") and not line.startswith("+++"):
            added += 1
        elif line.startswith("-") and not line.startswith("---"):
            removed += 1
    return added, removed


# The run ----------------------------------------------------------------------------------------


def archive_page(page: dict, day: str) -> dict:
    """Fetch one page and store today's copy. Returns the result shown on the overview."""
    days = storage.load_index(page["id"])
    earlier = [entry for entry in days if entry["day"] < day and entry["status"] != "failed"]
    today = next((entry for entry in days if entry["day"] == day), None)
    try:
        fetched = fetch(page["url"])
    except FetchError as error:
        if today and today["status"] != "failed":
            # A copy from earlier today stays; a failed retry does not replace it.
            return {"id": page["id"], "outcome": "failed", "error": f"{error} Kept the earlier copy from today."}
        entry = {"day": day, "status": "failed", "error": str(error), "fetched_at": utc_now()}
        storage.save_index(page["id"], [e for e in days if e["day"] != day] + [entry])
        return {"id": page["id"], "outcome": "failed", "error": str(error)}

    text, title = extract_text(fetched)
    extension = ARCHIVABLE_TYPES[fetched.content_type]
    prefix = storage.day_prefix(page["id"], day)
    entry = {
        "day": day,
        "status": "first",
        "fetched_at": utc_now(),
        "final_url": fetched.final_url,
        "http_status": fetched.status,
        "content_type": fetched.content_type,
        "extension": extension,
        "bytes": len(fetched.body),
        "text_bytes": len(text.encode()),
        "title": title[:300],
        "previous_day": None,
        "lines_added": 0,
        "lines_removed": 0,
    }
    if earlier:
        previous = earlier[-1]
        stored = storage.get_bytes(f"{storage.day_prefix(page['id'], previous['day'])}text.txt")
        before = stored[0].decode(errors="replace") if stored else ""
        added, removed = count_changes(before, text)
        entry |= {
            "previous_day": previous["day"],
            "lines_added": added,
            "lines_removed": removed,
            "status": "changed" if added or removed else "unchanged",
        }

    charset = f"; charset={fetched.charset}" if fetched.charset else ""
    storage.put_bytes(f"{prefix}page.{extension}", fetched.body, f"{fetched.content_type}{charset}")
    storage.put_bytes(f"{prefix}text.txt", text.encode(), "text/plain; charset=utf-8")
    storage.save_index(page["id"], [e for e in days if e["day"] != day] + [entry])
    return {"id": page["id"], "outcome": entry["status"]}


def run_archive(day: str, trigger: str, page_id: str | None = None, deadline: float | None = None) -> dict:
    """Archive every watched page, or one of them, as the copy for `day`.

    `deadline` is a Unix time from the queue delivery. Pages that cannot finish before it are
    skipped, so the delivery answers in time and the next run picks them up.
    """
    started = utc_now()
    pages = storage.load_pages()
    if page_id:
        pages = [page for page in pages if page["id"] == page_id]

    def work(page: dict) -> dict:
        if deadline and time.time() > deadline - config.FETCH_TIMEOUT - 20:
            return {"id": page["id"], "outcome": "skipped", "error": "The run ran out of time."}
        try:
            return archive_page(page, day)
        except storage.StorageError as error:
            return {"id": page["id"], "outcome": "failed", "error": str(error)}

    with ThreadPoolExecutor(max_workers=config.FETCH_WORKERS) as pool:
        results = list(pool.map(work, pages))

    summary = {
        "day": day,
        "trigger": trigger,
        "page_id": page_id,
        "started_at": started,
        "finished_at": utc_now(),
        "results": results,
    }
    storage.put_json("runs/latest.json", summary)
    return summary

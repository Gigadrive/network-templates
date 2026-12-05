"""Fetching pages, extracting their text, and saving one page's copy."""

import difflib
import hashlib
import ipaddress
import re
import socket
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import datetime, timezone
from html.parser import HTMLParser
from urllib.parse import urljoin, urlsplit, urlunsplit

import httpcore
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
    if literal is not None and not is_public_address(literal):
        raise InvalidUrl("Private and local network addresses cannot be archived.")
    if literal is None and ("." not in host or host.endswith((".localhost", ".local", ".internal"))):
        raise InvalidUrl("Use a public host name, such as example.com.")
    netloc = host if port is None else f"{host}:{port}"
    if ":" in host:
        netloc = f"[{host}]" if port is None else f"[{host}]:{port}"
    return urlunsplit((parts.scheme, netloc, parts.path or "/", parts.query, ""))


# IPv6 ranges refused on top of what Python counts as not global: ranges that carry an IPv4 address
# (IPv4-compatible, IPv4-translated, NAT64, 6to4, Teredo) and the old site-local range.
# IPv4-mapped addresses are checked as the IPv4 address inside.
REFUSED_NETWORKS = [
    ipaddress.ip_network(network)
    for network in (
        "::/96", "::ffff:0:0:0/96", "64:ff9b::/96", "64:ff9b:1::/48", "2002::/16", "2001::/32", "fec0::/10",
    )
]


def is_public_address(address: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    if isinstance(address, ipaddress.IPv6Address):
        if address.ipv4_mapped:
            return is_public_address(address.ipv4_mapped)
        if any(address in network for network in REFUSED_NETWORKS):
            return False
    return address.is_global and not address.is_multicast


def resolve_public(host: str, port: int, deadline: float) -> list[str]:
    """Resolve a host name once, and return its addresses only when every one of them is public.

    The fetch then connects to exactly these addresses, so a second lookup that answers with a
    private address (DNS rebinding) never takes place.
    """
    # getaddrinfo cannot be cancelled, so each lookup gets a thread of its own: one that hangs is
    # left behind when the fetch gives up, and never holds up the next lookup.
    outcome: dict = {}

    def lookup() -> None:
        try:
            outcome["found"] = socket.getaddrinfo(host, port, proto=socket.IPPROTO_TCP)
        except (OSError, UnicodeError) as error:
            outcome["error"] = error

    thread = threading.Thread(target=lookup, daemon=True)
    thread.start()
    thread.join(max(0.0, deadline - time.monotonic()))
    if thread.is_alive():
        raise FetchError(f"Looking up {host} took too long.")
    if "error" in outcome:
        raise FetchError(f"The host name {host} does not resolve.") from outcome["error"]
    addresses = list(dict.fromkeys(ipaddress.ip_address(sockaddr[0].split("%")[0]) for *_, sockaddr in outcome["found"]))
    if not addresses:
        raise FetchError(f"The host name {host} does not resolve.")
    if not all(is_public_address(address) for address in addresses):
        raise FetchError(f"{host} points at a private network address.")
    return [str(address) for address in addresses]


# Fetching ---------------------------------------------------------------------------------------


class _DeadlineStream(httpcore.NetworkStream):
    """A connection whose every read, write and TLS handshake ends by the fetch's deadline."""

    def __init__(self, stream: httpcore.NetworkStream, deadline: float) -> None:
        self._stream = stream
        self._deadline = deadline

    def _left(self, timeout: float | None, error: type[Exception]) -> float:
        left = self._deadline - time.monotonic()
        if left <= 0:
            raise error("The fetch ran out of time.")
        return left if timeout is None else min(timeout, left)

    def read(self, max_bytes: int, timeout: float | None = None) -> bytes:
        return self._stream.read(max_bytes, self._left(timeout, httpcore.ReadTimeout))

    def write(self, buffer: bytes, timeout: float | None = None) -> None:
        self._stream.write(buffer, self._left(timeout, httpcore.WriteTimeout))

    def close(self) -> None:
        self._stream.close()

    def start_tls(self, ssl_context, server_hostname: str | None = None, timeout: float | None = None):
        left = self._left(timeout, httpcore.ConnectTimeout)
        return _DeadlineStream(self._stream.start_tls(ssl_context, server_hostname, left), self._deadline)

    def get_extra_info(self, info: str):
        return self._stream.get_extra_info(info)


class _PinnedBackend(httpcore.NetworkBackend):
    """Opens connections to the addresses resolve_public checked, never to a fresh lookup.

    httpcore still sends the host name in the Host header and as the TLS server name, and checks
    the certificate against it.
    """

    def __init__(self, deadline: float) -> None:
        self.deadline = deadline
        self.addresses: dict[str, list[str]] = {}
        self._backend = httpcore.SyncBackend()

    def connect_tcp(self, host, port, timeout=None, local_address=None, socket_options=None):
        addresses = self.addresses.get(host)
        if not addresses:
            raise httpcore.ConnectError(f"{host} was not checked before connecting.")
        # Try each checked address in turn, such as the IPv4 one when the IPv6 one is dead. Each try
        # gets an equal share of the time left, so one that hangs cannot use up the whole deadline.
        failure: Exception = httpcore.ConnectTimeout("The fetch ran out of time.")
        for index, address in enumerate(addresses):
            left = self.deadline - time.monotonic()
            if left <= 0:
                break
            share = left / (len(addresses) - index)
            try:
                stream = self._backend.connect_tcp(
                    address, port, timeout=share if timeout is None else min(timeout, share),
                    local_address=local_address, socket_options=socket_options,
                )
            except (httpcore.ConnectError, httpcore.ConnectTimeout) as error:
                failure = error
                continue
            return _DeadlineStream(stream, self.deadline)
        raise failure

    def connect_unix_socket(self, path, timeout=None, socket_options=None):
        raise httpcore.ConnectError("Unix sockets are not used.")

    def sleep(self, seconds: float) -> None:
        time.sleep(seconds)


class _PinnedTransport(httpx.HTTPTransport):
    def __init__(self, backend: _PinnedBackend) -> None:
        super().__init__(trust_env=False)
        # httpx has no option for a network backend, so the pool it built is swapped for one that
        # uses ours, with the same certificate checks httpx makes by default.
        self._pool = httpcore.ConnectionPool(ssl_context=httpx.create_ssl_context(), network_backend=backend)


@dataclass
class Fetched:
    final_url: str
    status: int
    content_type: str
    charset: str | None
    body: bytes


def fetch(url: str) -> Fetched:
    """GET a page, following up to five redirects, within one deadline for the whole fetch."""
    deadline = time.monotonic() + config.FETCH_TIMEOUT
    too_slow = f"The page did not finish loading within {config.FETCH_TIMEOUT:.0f} seconds."
    backend = _PinnedBackend(deadline)
    headers = {
        "User-Agent": config.USER_AGENT,
        "Accept": "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5",
    }
    with httpx.Client(
        transport=_PinnedTransport(backend),
        headers=headers,
        timeout=config.FETCH_TIMEOUT,
        follow_redirects=False,
        trust_env=False,
    ) as http:
        for _ in range(config.MAX_REDIRECTS + 1):
            target = httpx.URL(url)
            host = target.raw_host.decode("ascii")
            if host not in backend.addresses:
                backend.addresses[host] = resolve_public(host, target.port or (443 if target.scheme == "https" else 80), deadline)
            try:
                with http.stream("GET", target) as response:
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
                        chunks.append(chunk)
                    return Fetched(
                        final_url=url,
                        status=response.status_code,
                        content_type=media_type,
                        charset=response.charset_encoding,
                        body=b"".join(chunks),
                    )
            except httpx.TimeoutException as error:
                raise FetchError(too_slow) from error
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


def changes_between(before: str, after: str) -> list[str]:
    """The lines that differ between two text extracts, as a unified diff with two lines of context."""
    return list(difflib.unified_diff(before.splitlines(), after.splitlines(), lineterm="", n=2))[2:]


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
        "charset": fetched.charset,
        "extension": extension,
        "bytes": len(fetched.body),
        "text_bytes": len(text.encode()),
        "title": title[:300],
        "previous_day": None,
        "previous_saved_at": None,
        "lines_added": 0,
        "lines_removed": 0,
    }
    # Compare with the last earlier day's copy, also when the page is archived again the same day,
    # so the day's status always says what changed since the day before.
    previous = earlier[-1] if earlier else None
    if previous:
        stored = storage.get_bytes(f"{storage.day_prefix(page['id'], previous['day'])}text.txt")
        diff = changes_between(stored.decode(errors="replace") if stored else "", text)
        added = sum(1 for line in diff if line.startswith("+"))
        removed = sum(1 for line in diff if line.startswith("-"))
        entry |= {
            "previous_day": previous["day"],
            "previous_saved_at": previous["fetched_at"],
            "lines_added": added,
            "lines_removed": removed,
            "status": "changed" if added or removed else "unchanged",
        }
        if diff:
            storage.put_bytes(f"{prefix}changes.txt", "\n".join(diff[:3000]).encode(), "text/plain")

    storage.put_bytes(f"{prefix}page.{extension}", fetched.body, fetched.content_type)
    storage.put_bytes(f"{prefix}text.txt", text.encode(), "text/plain")
    storage.save_index(page["id"], [e for e in days if e["day"] != day] + [entry])
    return {"id": page["id"], "outcome": entry["status"]}


def run_locally(day: str, page_id: str | None = None) -> list[dict]:
    """Archive every page, or one, inside this process. Used on your machine, where there is no queue."""
    pages = storage.load_pages()
    if page_id:
        pages = [page for page in pages if page["id"] == page_id]
    with ThreadPoolExecutor(max_workers=3) as pool:
        return list(pool.map(lambda page: archive_page(page, day), pages))

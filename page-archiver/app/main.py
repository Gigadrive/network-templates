"""Routes: the signed-in archive browser, and the queue consumer the platform posts runs to."""

import asyncio
import calendar
import json
import re
import time
from datetime import date, datetime, timezone
from pathlib import Path
from urllib.parse import parse_qs, quote, urlsplit

from fastapi import FastAPI, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates

from . import api, archiver, auth, config, queue, storage

HERE = Path(__file__).parent
PAGE_ID = re.compile(r"^[0-9a-f]{12}$")
DAY = re.compile(r"^\d{4}-\d{2}-\d{2}$")
TEMPLATE_URL = "https://gigadrive.de/network/templates/page-archiver"

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
app.mount("/static", StaticFiles(directory=HERE / "static"), name="static")
templates = Jinja2Templates(directory=HERE / "templates")

NOTICES = {
    "added": "Page added. Its first copy is saved in tonight's run, or select Archive now.",
    "removed": "Page removed. Its saved copies stay in the bucket.",
    "queued": "Queued. Each page is saved in its own run, and the copies appear here within a minute or two.",
    "repeated": "Those pages were already queued in the last minute.",
    "archived": "Archived.",
}


# Helpers ----------------------------------------------------------------------------------------


def size(value: int | None) -> str:
    if value is None:
        return ""
    if value < 1024:
        return f"{value} B"
    if value < 1024 * 1024:
        return f"{value / 1024:.1f} KB"
    return f"{value / 1024 / 1024:.1f} MB"


def long_date(day: str) -> str:
    parsed = date.fromisoformat(day)
    return f"{parsed.strftime('%a')}, {parsed.day} {parsed.strftime('%b %Y')}"


def time_of(stamp: str | None) -> str:
    if not stamp:
        return ""
    return datetime.fromisoformat(stamp).astimezone(timezone.utc).strftime("%H:%M UTC")


def long_date_time(stamp: str) -> str:
    return f"{long_date(stamp[:10])} at {time_of(stamp)}"


templates.env.filters.update(size=size, long_date=long_date, time_of=time_of, long_date_time=long_date_time)
templates.env.globals.update(template_url=TEMPLATE_URL)


def today() -> str:
    return datetime.now(timezone.utc).date().isoformat()


def render(request: Request, name: str, status_code: int = 200, **context) -> HTMLResponse:
    return templates.TemplateResponse(request, name, context, status_code=status_code)


def not_found(request: Request, message: str = "There is nothing at this address.") -> HTMLResponse:
    return render(request, "message.html", 404, title="Not found", message=message)


def guard(request: Request) -> Response | None:
    """A response for visitors who may not see the archive yet, or None to carry on."""
    if not auth.signed_in(request):
        target = quote(request.url.path)
        return RedirectResponse(f"/login?next={target}", status_code=303)
    if not config.storage_configured():
        return render(request, "setup.html", 503, missing=config.missing_storage_settings())
    return None


async def form_fields(request: Request) -> dict[str, str]:
    """The fields of a submitted HTML form. Any other kind of body reads as an empty form."""
    if request.headers.get("content-type", "").split(";")[0].strip() != "application/x-www-form-urlencoded":
        return {}
    body = (await request.body()).decode(errors="replace")
    try:
        fields = parse_qs(body, max_num_fields=10)
    except ValueError as error:  # More fields than any form here has.
        raise HTTPException(400, "Too many form fields.") from error
    return {key: values[0] for key, values in fields.items()}


def find_page(page_id: str) -> dict | None:
    if not PAGE_ID.match(page_id):
        return None
    return next((page for page in storage.load_pages() if page["id"] == page_id), None)


def find_day(page_id: str, day: str) -> tuple[dict, list[dict], dict] | None:
    page = find_page(page_id)
    if page is None or not DAY.match(day):
        return None
    days = storage.load_index(page_id)
    entry = next((entry for entry in days if entry["day"] == day and entry["status"] != "failed"), None)
    return (page, days, entry) if entry else None


def months_for(days: list[dict], limit: int = 12) -> list[dict]:
    """Month grids, newest first, for every month that holds an archived day."""
    by_day = {entry["day"]: entry for entry in days}
    months = sorted({entry["day"][:7] for entry in days}, reverse=True)[:limit]
    grids = []
    for month in months:
        year, number = int(month[:4]), int(month[5:])
        weeks = [
            [
                {"day": cell.isoformat(), "number": cell.day, "entry": by_day.get(cell.isoformat())}
                if cell.month == number
                else None
                for cell in week
            ]
            for week in calendar.Calendar(firstweekday=0).monthdatescalendar(year, number)
        ]
        grids.append({"label": date(year, number, 1).strftime("%B %Y"), "weeks": weeks})
    return grids


@app.exception_handler(storage.StorageError)
async def storage_unavailable(request: Request, error: storage.StorageError):
    if isinstance(error.__cause__, api.CredentialError):
        return render(request, "message.html", 502, title="The app's credential was refused", message=str(error))
    return render(
        request,
        "message.html",
        502,
        title="The archive bucket did not answer",
        message=f"{error} Try again in a minute.",
    )


@app.middleware("http")
async def security_headers(request: Request, call_next):
    # The queue consumer is called by the platform and checks its own signature instead.
    if request.method not in ("GET", "HEAD") and request.url.path != "/queues/archive":
        if auth.cross_site(request):
            return Response("Cross-site requests are refused.", status_code=403, media_type="text/plain")
    response = await call_next(request)
    response.headers.setdefault(
        "Content-Security-Policy",
        "default-src 'self'; script-src 'none'; img-src 'self' data:; frame-ancestors 'self'; form-action 'self'",
    )
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("Referrer-Policy", "same-origin")
    return response


# Signing in -------------------------------------------------------------------------------------


@app.get("/login", response_class=HTMLResponse)
def login_form(request: Request, next: str = "/"):
    return render(request, "login.html", locked=not config.ADMIN_PASSWORD, next=next, error=None)


@app.post("/login")
async def login(request: Request):
    fields = await form_fields(request)
    target = fields.get("next", "/")
    if not target.startswith("/") or target.startswith("//") or "\\" in target:
        target = "/"
    if not auth.password_matches(fields.get("password", "")):
        await asyncio.sleep(0.5)  # Slows down guessing.
        return render(
            request, "login.html", 401, locked=not config.ADMIN_PASSWORD, next=target, error="Wrong password."
        )
    response = RedirectResponse(target, status_code=303)
    response.set_cookie(
        auth.COOKIE_NAME,
        auth.new_session(),
        max_age=auth.SESSION_SECONDS,
        httponly=True,
        samesite="lax",
        secure=bool(config.DEPLOYMENT_ID),
    )
    return response


@app.post("/logout")
def logout():
    response = RedirectResponse("/login", status_code=303)
    # A browser only removes a cookie when the removal carries the same attributes. A __Host- cookie
    # is always Secure, so a removal without Secure would be ignored.
    response.delete_cookie(auth.COOKIE_NAME, path="/", httponly=True, samesite="lax", secure=bool(config.DEPLOYMENT_ID))
    return response


# The archive ------------------------------------------------------------------------------------


@app.get("/", response_class=HTMLResponse)
def overview(request: Request, notice: str = "", error: str = ""):
    if blocked := guard(request):
        return blocked
    pages = storage.load_pages()
    indexes = storage.load_indexes([page["id"] for page in pages])
    rows = []
    for page in pages:
        days = indexes[page["id"]]
        kept = [entry for entry in days if entry["status"] != "failed"]
        changes = [entry for entry in kept if entry["status"] == "changed"]
        rows.append(
            {
                "page": page,
                "latest": days[-1] if days else None,
                "latest_copy": kept[-1] if kept else None,
                "copies": len(kept),
                "last_change": changes[-1]["day"] if changes else None,
            }
        )
    saved = [row["latest"]["fetched_at"] for row in rows if row["latest"]]
    return render(
        request,
        "overview.html",
        rows=rows,
        last_saved=max(saved) if saved else None,
        notice=NOTICES.get(notice),
        error=error[:300] or None,
        max_pages=config.MAX_PAGES,
        local=not config.DEPLOYMENT_ID,
    )


@app.post("/pages")
async def add_page(request: Request):
    if blocked := guard(request):
        return blocked
    fields = await form_fields(request)
    try:
        url = archiver.normalize_url(fields.get("url", ""))
    except archiver.InvalidUrl as error:
        return RedirectResponse(f"/?error={quote(str(error))}", status_code=303)
    label = " ".join(fields.get("label", "").split())[:80]
    if not label:
        parts = urlsplit(url)
        label = parts.hostname + (parts.path if parts.path != "/" else "")
    pages = storage.load_pages()
    page_id = archiver.page_id_for(url)
    if any(page["id"] == page_id for page in pages):
        return RedirectResponse(f"/?error={quote('That page is already on the list.')}", status_code=303)
    if len(pages) >= config.MAX_PAGES:
        message = f"The list holds at most {config.MAX_PAGES} pages. Remove one first."
        return RedirectResponse(f"/?error={quote(message)}", status_code=303)
    pages.append({"id": page_id, "url": url, "label": label, "added_at": archiver.utc_now()})
    storage.save_pages(pages)
    return RedirectResponse("/?notice=added", status_code=303)


@app.post("/pages/{page_id}/delete")
def remove_page(request: Request, page_id: str):
    if blocked := guard(request):
        return blocked
    pages = storage.load_pages()
    storage.save_pages([page for page in pages if page["id"] != page_id])
    return RedirectResponse("/?notice=removed", status_code=303)


@app.post("/archive")
async def archive_now(request: Request):
    if blocked := guard(request):
        return blocked
    fields = await form_fields(request)
    page_id = fields.get("page") or None
    back = f"/pages/{page_id}" if page_id else "/"
    if page_id and find_page(page_id) is None:
        return not_found(request)
    if not config.DEPLOYMENT_ID:
        # No queue on your machine: archive inside this request instead.
        await run_in_threadpool(archiver.run_locally, today(), page_id)
        return RedirectResponse(f"{back}?notice=archived", status_code=303)
    page_ids = [page_id] if page_id else [page["id"] for page in storage.load_pages()]
    # The minute in the key lets you archive a page again later the same day, while repeated
    # clicks within one minute queue it once.
    minute = int(time.time() // 60)
    try:
        queued = await run_in_threadpool(queue.send_pages, page_ids, today(), f":manual:{minute}")
    except queue.QueueError as error:
        return RedirectResponse(f"{back}?error={quote(f'Could not queue the pages. {error}')}", status_code=303)
    return RedirectResponse(f"{back}?notice={'queued' if queued else 'repeated'}", status_code=303)


@app.get("/pages/{page_id}", response_class=HTMLResponse)
def page_history(request: Request, page_id: str, notice: str = "", error: str = ""):
    if blocked := guard(request):
        return blocked
    page = find_page(page_id)
    if page is None:
        return not_found(request, "That page is not on the list.")
    days = storage.load_index(page_id)
    return render(
        request,
        "page.html",
        page=page,
        days=list(reversed(days)),
        months=months_for(days),
        notice=NOTICES.get(notice),
        error=error[:300] or None,
    )


@app.get("/pages/{page_id}/{day}", response_class=HTMLResponse)
def copy_view(request: Request, page_id: str, day: str, tab: str = "page"):
    if blocked := guard(request):
        return blocked
    found = find_day(page_id, day)
    if found is None:
        return not_found(request, "No copy was saved for that page on that day.")
    page, days, entry = found
    kept = [item["day"] for item in days if item["status"] != "failed"]
    position = kept.index(day)
    context = {
        "page": page,
        "entry": entry,
        "tab": tab if tab in ("page", "text", "changes") else "page",
        "older": kept[position - 1] if position > 0 else None,
        "newer": kept[position + 1] if position + 1 < len(kept) else None,
        "text": None,
        "diff": None,
    }
    if context["tab"] == "text":
        stored = storage.get_bytes(f"{storage.day_prefix(page_id, day)}text.txt")
        context["text"] = stored.decode(errors="replace") if stored else ""
    if context["tab"] == "changes" and entry["status"] == "changed":
        stored = storage.get_bytes(f"{storage.day_prefix(page_id, day)}changes.txt")
        context["diff"] = stored.decode(errors="replace").splitlines() if stored else []
    return render(request, "copy.html", **context)


def stored_copy(page_id: str, day: str, part: str) -> tuple[bytes, str, str] | None:
    found = find_day(page_id, day)
    if found is None:
        return None
    page, _, entry = found
    key = "text.txt" if part == "text" else f"page.{entry['extension']}"
    stored = storage.get_bytes(f"{storage.day_prefix(page_id, day)}{key}")
    if stored is None:
        return None
    host = urlsplit(page["url"]).hostname or "page"
    if part == "text":
        return stored, "text/plain; charset=utf-8", f"{host}-{day}.txt"
    charset = f"; charset={entry['charset']}" if entry.get("charset") else ""
    return stored, f"{entry['content_type']}{charset}", f"{host}-{day}.{entry['extension']}"


# A stored copy is someone else's HTML. It is served with a sandbox policy that gives it an opaque
# origin and blocks scripts, forms, plugins and every request it would make (stylesheets, images,
# fonts), so it can neither run code as this app nor tell the original site that it was opened.
SANDBOX_POLICY = "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; frame-ancestors 'self'"


@app.get("/pages/{page_id}/{day}/raw")
def raw_copy(request: Request, page_id: str, day: str):
    if blocked := guard(request):
        return blocked
    found = stored_copy(page_id, day, "page")
    if found is None:
        return not_found(request)
    body, content_type, _ = found
    return Response(
        body,
        media_type=content_type,
        headers={"Content-Security-Policy": SANDBOX_POLICY, "Cache-Control": "private, max-age=3600"},
    )


@app.get("/pages/{page_id}/{day}/download")
def download_copy(request: Request, page_id: str, day: str, part: str = "page"):
    if blocked := guard(request):
        return blocked
    found = stored_copy(page_id, day, "text" if part == "text" else "page")
    if found is None:
        return not_found(request)
    body, content_type, filename = found
    return Response(
        body,
        media_type=content_type,
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Content-Security-Policy": SANDBOX_POLICY,
        },
    )


# The queue consumer -----------------------------------------------------------------------------


def dead_letter(reason: str) -> JSONResponse:
    """Retrying cannot fix this delivery, so tell the queue to keep it as a dead letter."""
    return JSONResponse(
        {"error": reason},
        status_code=400,
        headers={"x-gigadrive-queue-action": "dead-letter", "x-gigadrive-queue-error": reason},
    )


@app.post("/queues/archive")
async def consume(request: Request):
    body = await request.body()
    headers = {name.lower(): value for name, value in request.headers.items()}
    if not queue.verify_signature(headers, body):
        return JSONResponse({"error": "Missing or invalid queue signature"}, status_code=401)
    if headers.get("content-type", "").split(";")[0].strip() != "application/json":
        return dead_letter("The message must be sent as application/json")
    try:
        message = json.loads(body)
    except ValueError:
        return dead_letter("The message is not JSON")
    if not isinstance(message, dict) or message.get("kind") not in ("run", "page"):
        return dead_letter('Expected { "kind": "run" } or { "kind": "page" }')

    if message["kind"] == "run":
        # The nightly tick: queue one message per page. A scheduled tick names its time, so a
        # retried tick still files its copies under that day, and the deduplication key per page
        # and day means a retry queues nothing twice.
        scheduled = headers.get("x-schedule-time", "")
        day = scheduled[:10] if DAY.match(scheduled[:10]) else today()
        try:
            pages = await run_in_threadpool(storage.load_pages)
            queued = await run_in_threadpool(queue.send_pages, [page["id"] for page in pages], day)
        except (storage.StorageError, queue.QueueError) as error:
            return JSONResponse({"error": str(error)}, status_code=503)  # The queue retries it.
        return {"day": day, "queued": queued}

    page_id, day = message.get("page"), message.get("day")
    if not isinstance(page_id, str) or not PAGE_ID.match(page_id):
        return dead_letter("page must be a page id")
    if not isinstance(day, str) or not DAY.match(day):
        return dead_letter("day must be a date such as 2026-12-05")
    try:
        page = await run_in_threadpool(find_page, page_id)
        if page is None:
            return {"page": page_id, "outcome": "removed from the list"}
        result = await run_in_threadpool(archiver.archive_page, page, day)
    except storage.StorageError as error:
        return JSONResponse({"error": str(error)}, status_code=503)  # The queue retries it.
    # A page that could not be fetched is recorded as failed for the day. Retrying the delivery
    # would only fetch it again, so it is acknowledged either way.
    return result

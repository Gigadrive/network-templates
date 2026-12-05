"""Calls to the Gigadrive Network API with the Function's own credential.

There is no Python SDK, so this does what the SDK does: it exchanges GIGADRIVE_CLIENT_ID and
GIGADRIVE_CLIENT_SECRET for an access token at /oauth2/token, reuses the token until shortly before
it expires, and sends it as a bearer token.
"""

import threading
import time

import httpx

from . import config


class ApiError(Exception):
    """The API could not be reached, or refused the request."""


class CredentialError(ApiError):
    """The token request refused the client ID and secret."""


http = httpx.Client(timeout=httpx.Timeout(20.0, connect=10.0))

_token_lock = threading.Lock()
_token = {"value": "", "expires": 0.0}


def access_token() -> str:
    with _token_lock:
        if _token["value"] and time.time() < float(_token["expires"]) - 30:
            return str(_token["value"])
        if not (config.CLIENT_ID and config.CLIENT_SECRET):
            raise ApiError("GIGADRIVE_CLIENT_ID and GIGADRIVE_CLIENT_SECRET are not set.")
        try:
            response = http.post(
                f"{config.API_BASE_URL}/oauth2/token",
                auth=(config.CLIENT_ID, config.CLIENT_SECRET),
                data={"grant_type": "client_credentials"},
            )
        except httpx.HTTPError as error:
            raise ApiError(f"The token request failed: {error.__class__.__name__}.") from error
        if response.status_code in (400, 401, 403):
            raise CredentialError(
                "The API refused the app's credential: it is invalid or has expired. A deployed app gets a"
                " new one with its next deployment; on your machine, create a new API key for .env."
            )
        if response.status_code != 200:
            raise ApiError(f"The token request answered {response.status_code}.")
        body = response.json()
        _token["value"] = body["access_token"]
        _token["expires"] = time.time() + float(body.get("expires_in", 300))
        return str(_token["value"])


def call(method: str, path: str, *, params: dict | None = None, json: dict | None = None) -> httpx.Response:
    """One request to /applications/<this application>/<path>.

    A deployed Function's token already belongs to one environment. An API key used on your machine
    does not, so STORAGE_ENVIRONMENT names the environment there.
    """
    params = dict(params or {})
    if config.STORAGE_ENVIRONMENT:
        params["environment"] = config.STORAGE_ENVIRONMENT
    url = f"{config.API_BASE_URL}/applications/{config.APPLICATION_ID}/{path}"
    for attempt in range(3):
        try:
            response = http.request(
                method, url, params=params, json=json, headers={"Authorization": f"Bearer {access_token()}"}
            )
        except httpx.HTTPError as error:
            if attempt == 2:
                raise ApiError(f"{method} {path} failed: {error.__class__.__name__}.") from error
            time.sleep(0.5 * (attempt + 1))
            continue
        if response.status_code in (502, 503, 504) and attempt < 2:
            time.sleep(0.5 * (attempt + 1))
            continue
        return response
    raise ApiError(f"{method} {path} failed.")

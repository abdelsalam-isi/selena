"""HTTP transport for connectors (Hermes side, candidate, G3a).

Stdlib only — no google-api-python-client / PyGithub dependency. Provider
clients speak raw REST (Gmail v1, Calendar v3, GitHub REST 2022-11-28)
through this one transport so tests can prove OUR logic against a stub
without any credentials, and so the real transport can be swapped without
touching a connector.

Rules:
- The transport never logs headers or bodies. Callers that record a
  request (StubTransport, for tests) MUST redact ``Authorization``.
- Timeouts are mandatory (default 15 s); a transport failure is a
  provider_error, never a silent empty result.
- 429 / 5xx responses are returned, not raised: the connector decides
  (rate_limited vs provider_error) from status + headers.
"""

from __future__ import annotations

import json
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from typing import Any, Callable, Protocol

from .errors import ConnectorError

DEFAULT_TIMEOUT_SECONDS = 15.0
REDACTED_HEADER = "[redacted]"


@dataclass
class HttpResponse:
    status: int
    headers: dict  # lower-cased header names
    body: bytes = b""

    def json(self) -> dict | list:
        """Parsed body. Providers return objects for single resources and
        arrays for list endpoints — both are allowed."""
        if not self.body:
            return {}
        try:
            return json.loads(self.body.decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            raise ConnectorError("provider_error", "Provider returned a non-JSON response.")

    def text(self) -> str:
        return self.body.decode("utf-8", errors="replace")


class HttpTransport(Protocol):
    """request() returns the raw response; it raises ConnectorError only
    for transport-level failure (DNS, connect, timeout)."""

    def request(self, method: str, url: str, headers: dict | None = None,
                body: bytes | None = None, timeout: float = DEFAULT_TIMEOUT_SECONDS) -> HttpResponse:
        ...


def redact_headers(headers: dict | None) -> dict:
    """Copy of headers safe to record/log: Authorization is never kept."""
    out = {}
    for key, value in (headers or {}).items():
        if key.lower() == "authorization":
            out[key] = REDACTED_HEADER
        else:
            out[key] = value
    return out


class UrllibTransport:
    """Real transport (stdlib urllib). Used only at the network boundary,
    after the Sentinel gate allowed the call and the vault resolved the
    credential — the connector hands it an already-resolved Bearer token,
    never a surrogate."""

    def request(self, method: str, url: str, headers: dict | None = None,
                body: bytes | None = None, timeout: float = DEFAULT_TIMEOUT_SECONDS) -> HttpResponse:
        req = urllib.request.Request(url, data=body, headers=headers or {}, method=method)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return HttpResponse(status=resp.status,
                                    headers={k.lower(): v for k, v in resp.headers.items()},
                                    body=resp.read())
        except urllib.error.HTTPError as exc:
            return HttpResponse(status=exc.code,
                                headers={k.lower(): v for k, v in exc.headers.items()},
                                body=exc.read())
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            raise ConnectorError("provider_error", f"Network request failed: {type(exc).__name__}.")


@dataclass
class RecordedRequest:
    method: str
    url: str
    headers: dict  # redacted
    body: bytes | None = None


class StubTransport:
    """Test transport. Routes are (method, url-prefix) -> HttpResponse or a
    handler callable(method, url, headers, body) -> HttpResponse. Every
    request is recorded with redacted headers. Unmatched requests get a
    404 stub — tests must register the routes they expect, so an
    unexpected live-shaped call fails loudly instead of passing silently.
    """

    def __init__(self):
        self.routes: list[tuple[str, str, Any]] = []
        self.recorded: list[RecordedRequest] = []

    def add(self, method: str, url_prefix: str, response: Any) -> None:
        self.routes.append((method.upper(), url_prefix, response))

    def add_json(self, method: str, url_prefix: str, status: int, payload: dict | list,
                 headers: dict | None = None) -> None:
        self.add(method, url_prefix, HttpResponse(
            status=status, headers={k.lower(): v for k, v in (headers or {}).items()},
            body=json.dumps(payload).encode("utf-8")))

    def request(self, method: str, url: str, headers: dict | None = None,
                body: bytes | None = None, timeout: float = DEFAULT_TIMEOUT_SECONDS) -> HttpResponse:
        self.recorded.append(RecordedRequest(
            method=method.upper(), url=url, headers=redact_headers(headers), body=body))
        for route_method, prefix, response in self.routes:
            if route_method == method.upper() and url.startswith(prefix):
                if callable(response):
                    return response(method, url, headers or {}, body)
                return response
        return HttpResponse(status=404, headers={}, body=b'{"error": "stub: no route"}')

    def last(self) -> RecordedRequest | None:
        return self.recorded[-1] if self.recorded else None

    def calls_to(self, url_prefix: str) -> list[RecordedRequest]:
        return [r for r in self.recorded if r.url.startswith(url_prefix)]

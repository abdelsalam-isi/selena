"""Transport abstraction for provider clients (Hermes side, candidate).

Every provider client talks HTTP only through a ``Transport``. That is
what makes the whole package testable without credentials and without
network: tests inject ``StubTransport``; live wiring injects
``UrllibTransport`` (real HTTPS, stdlib only).

Rules:
* The transport never receives a raw secret from agent code — the API
  key arrives already resolved by the gate layer (see gate_adapter) and
  is passed as a constructor argument to the client, never in a call arg.
* ``StubTransport`` is deterministic: a fixed mapping of
  (method, path-substring) -> (status, json). Unknown routes 404.
* ``RecordingStubTransport`` additionally records every request so tests
  can prove exactly-once behaviour (idempotency) and that no credential
  leaked into a URL or a log line.
"""

from __future__ import annotations

import json
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from typing import Any, Callable, Optional

from .errors import ProviderError
from .vault_adapter import redact


@dataclass
class HttpResponse:
    status: int
    body: dict

    def json(self) -> dict:
        return self.body


class Transport:
    """Interface: request(method, url, headers, json_body, form_body)
    -> HttpResponse. ``json_body`` is a JSON payload; ``form_body`` is
    an application/x-www-form-urlencoded payload (Stripe, Amadeus
    token). At most one of them is set per request."""

    def request(self, method: str, url: str, headers: dict | None = None,
                json_body: dict | None = None,
                form_body: dict | None = None) -> HttpResponse:
        raise NotImplementedError


class UrllibTransport(Transport):
    """Real HTTPS transport (stdlib only). Used ONLY by live wiring."""

    def __init__(self, timeout_s: float = 30.0):
        self.timeout_s = timeout_s

    def request(self, method, url, headers=None, json_body=None, form_body=None):
        if form_body is not None:
            import urllib.parse
            data = urllib.parse.urlencode(form_body, doseq=True).encode()
            content_type = "application/x-www-form-urlencoded"
        else:
            data = json.dumps(json_body).encode() if json_body is not None else None
            content_type = "application/json"
        req = urllib.request.Request(url, data=data, method=method.upper())
        for k, v in (headers or {}).items():
            req.add_header(k, v)
        if data is not None:
            req.add_header("Content-Type", content_type)
        try:
            with urllib.request.urlopen(req, timeout=self.timeout_s) as resp:
                return HttpResponse(resp.status, json.loads(resp.read() or b"{}"))
        except urllib.error.HTTPError as exc:
            try:
                payload = json.loads(exc.read() or b"{}")
            except Exception:  # noqa: BLE001
                payload = {}
            raise ProviderError("http", f"HTTP {exc.code} from provider",
                                unknown_outcome=method.upper() in ("POST", "PUT", "PATCH")
                                and exc.code >= 500) from exc
        except Exception as exc:  # noqa: BLE001 - network failure, outcome unknown on writes
            raise ProviderError("http", f"network error: {exc}",
                                unknown_outcome=method.upper() in ("POST", "PUT", "PATCH")) from exc


@dataclass
class StubRoute:
    method: str
    path_contains: str
    status: int
    body: dict | Callable[[dict | None], dict]


class StubTransport(Transport):
    """Deterministic fake provider. No network, no credentials."""

    def __init__(self, routes: list[StubRoute] | None = None):
        self.routes: list[StubRoute] = list(routes or [])
        self.calls: list[dict] = []

    def add(self, method: str, path_contains: str, status: int, body) -> None:
        self.routes.append(StubRoute(method, path_contains, status, body))

    def request(self, method, url, headers=None, json_body=None, form_body=None):
        redacted_headers = {k: redact(v) for k, v in (headers or {}).items()}
        self.calls.append({"method": method, "url": redact(url),
                           "headers": redacted_headers,
                           "json_body": json_body,
                           "form_body": form_body})
        for route in self.routes:
            if route.method == method.upper() and route.path_contains in url:
                body = route.body(json_body) if callable(route.body) else route.body
                return HttpResponse(route.status, body)
        return HttpResponse(404, {"error": "stub: no route matches this request"})


def require_ok(resp: HttpResponse, provider: str, what: str,
               *, is_write: bool = False) -> dict:
    """Raise ProviderError on HTTP >= 400. ``unknown_outcome`` is set
    ONLY for writes (POST/PUT/PATCH/DELETE) failing with 5xx: the
    outcome of a READ is never unknown — a failed read simply did not
    happen. Callers must pass ``is_write=True`` for writes (d8)."""
    if resp.status >= 400:
        raise ProviderError(provider, f"{what} failed (HTTP {resp.status})",
                            unknown_outcome=is_write and resp.status >= 500)
    return resp.body

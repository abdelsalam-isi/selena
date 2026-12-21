"""Provider client base (Hermes side, candidate).

Every provider is a client module with a documented API surface:
* constructor takes ``api_key`` (already vault-resolved by the gate
  layer — never a surrogate, never read by agent code) and a
  ``Transport`` (real HTTPS in live wiring, ``StubTransport`` in tests).
* ``mode`` is ``"test"`` (sandbox) or ``"live"``. Test is the default;
  live requires an explicit opt-in flag so a test key can never be
  mistaken for a live one.
* No client logs its key, a card number, or a full response containing
  traveller PII. Errors carry provider + HTTP status only.
"""

from __future__ import annotations

from typing import Any

from ..errors import ValidationError
from ..transport import Transport, UrllibTransport, require_ok
from ..vault_adapter import redact


class ProviderClient:
    name: str = "base"
    base_url_test: str = ""
    base_url_live: str = ""

    def __init__(self, *, api_key: str | None = None, mode: str = "test",
                 transport: Transport | None = None):
        if mode not in ("test", "live"):
            raise ValidationError("mode must be 'test' or 'live'")
        if "{{vault:" in (api_key or ""):
            # A surrogate reached a client: the gate did NOT resolve it.
            # Fail closed rather than sending a surrogate to a provider.
            raise ValidationError(
                f"{self.name}: unresolved vault surrogate passed to provider client.")
        self.api_key = api_key
        self.mode = mode
        self.transport = transport or UrllibTransport()
        self.base_url = self.base_url_live if mode == "live" else self.base_url_test

    def _headers(self, extra: dict | None = None) -> dict:
        headers: dict[str, str] = {"Accept": "application/json"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"
        if extra:
            headers.update(extra)
        return headers

    def _get(self, path: str, provider: str, what: str) -> dict:
        resp = self.transport.request("GET", self.base_url + path,
                                      headers=self._headers())
        return require_ok(resp, provider, what)

    def _post(self, path: str, body: dict, provider: str, what: str,
              idempotency_key: str | None = None) -> dict:
        headers = self._headers()
        if idempotency_key:
            headers["Idempotency-Key"] = idempotency_key
        resp = self.transport.request("POST", self.base_url + path,
                                      headers=headers, json_body=body)
        return require_ok(resp, provider, what, is_write=True)

    @staticmethod
    def safe_error_text(exc: Exception) -> str:
        return redact(str(exc))

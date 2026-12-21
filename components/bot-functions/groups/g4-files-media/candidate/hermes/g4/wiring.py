"""Wiring: how G4 plugs into Hermes (candidate — deploy-time notes).

NOT live wiring. Nothing here is imported by the live gateway; the
deploy step (owner order + quiet window + §36 live) must:

1. Copy ``candidate/hermes/g4/`` and ``candidate/hermes/sentinel/``
   into the Hermes tree (``hermes/g4/``, ``hermes/sentinel/``) on a
   SEPARATE copy first; prove the §36 ``tools/user_scope.py`` root
   derivation agrees with ``sentinel/workspace.py`` (same rule, two
   implementations — the deploy check in the Sentinel candidate's
   ``wiring.py`` covers this).
2. Register the 15 tools in ``g4/tools.py`` (``TOOL_DEFS``) with the
   front agent's tool registry, scoped to the calling user.
3. Choose providers + credentials (NAMED GAPS — see REPORT.md):
   - image provider: base_url + model + vault ``image_api_key``
     (Rooya OpenAI-compatible key is the natural candidate).
   - audio provider: base_url + model + vault ``audio_api_key``.
   - translation: LibreTranslate instance URL (self-hosted, no key)
     or a vendor key.
   - notes: per-user OAuth connect flow (Google) / PAT (Notion) —
     the connect flow itself is G3a's; G4 only consumes the vault.
     Vault names are the canonical dotted ones: the user's
     ``google.refresh_token`` + ``notion.token``; the Selena app's
     OAuth client id/secret are vault entries owned by ``selena-app``
     (``google.client_id`` / ``google.client_secret``), NOT per-user
     entries. The old undotted names (``google_refresh_token``,
     ``google_oauth_client_id``, ``google_oauth_client_secret``,
     ``notion_token``) are gone.
4. Serve share links: ``GET /s/<token>`` -> ``ShareStore.resolve``
   -> fresh 5-minute download grant -> file bytes from the OWNER's
   workspace only. The route must run behind the same §36 gate as
   everything else; a share token is a capability, not an identity.
   HMAC KEY PERSISTENCE (D3): the download-grant HMAC key is one
   32-byte key per owner, stored hex-encoded at
   ``library/.shares-hmac-key`` (0600) inside the owner's workspace
   and created once — every ``ShareStore`` instance for that owner
   (any process, any request) reuses it, so grants verify across
   processes. Deploy may instead inject a key: explicit ``hmac_key``
   argument to ``ShareStore`` (or ``G4Config.share_hmac_key``), or
   the ``SELENA_SHARE_HMAC_KEY`` env var (hex or base64). A deploy
   that wipes workspaces must back up the key files, or set the env
   var, or every outstanding grant stops verifying.
5. Serve generated media / meeting artifacts from the owner's
   workspace through the existing per-user download path (round-6 #3
   upload/download rules: 200 MB allow / 201 MB refuse still apply
   to uploads; generated files are bounded by provider limits).
6. Quota: image/audio/translation calls are metered like chat tokens
   (count provider cost against the user's daily quota; fail closed
   when the quota gate refuses — never generate on a refused turn).
7. Register the G4 connector tools with the front agent TWO ways:
   (a) the 15 ``TOOL_DEFS`` in ``g4/tools.py`` (the Hermes tool
   surface, per-call user scoping, notes writes take a ``guard``);
   (b) the canonical never-raising JSON ``dispatch`` in
   ``g4/connectors/registry.py`` (``TOOL_DEFINITIONS``, G3a shape)
   for the agent's connector-tool path. Both are the same connectors.
8. Wire the write guard: connector writes (notes create/update,
   Drive create/delete/upload) require a ``DefaultGuard`` in the
   ``ConnectorContext`` plus a scoped grant (``GrantStore.grant_once``)
   for the exact (user, service, action, destination). No guard
   configured ⇒ writes are denied, fail-closed. NAMED GAP (inherited
   from G3a gap G-8): no code path turns an answered ``approval_id``
   into a ``GrantStore`` grant — that approval→grant redemption loop
   is gateway/Selena work; until it exists, writes are deny-only
   unless a grant was minted in code.
9. Locking: library index / shares JSON writes are serialised by an
   flock on ``library/.lock`` (same host only). Multi-host writers
   are a named gap (REPORT.md gap 11).

Config object (deploy fills it; defaults are stub/offline so tests
and dry runs never touch a network):
"""

from __future__ import annotations

from dataclasses import dataclass


@dataclass
class G4Config:
    home_root: str = "/srv/selena-users"
    # Image generation (OpenAI-compatible). None = stub/offline.
    image_base_url: str | None = None
    image_model: str = "gpt-image-1"
    # Audio / TTS (OpenAI-compatible). None = stub/offline.
    audio_base_url: str | None = None
    audio_model: str = "tts-1"
    # Translation (LibreTranslate-compatible). None = stub/offline.
    translate_base_url: str | None = None
    # Share-link serving.
    share_base_path: str = "/s"
    download_grant_seconds: int = 300
    # Download-grant HMAC key override (32 bytes). None = use the
    # persisted per-owner key file (library/.shares-hmac-key), or
    # $SELENA_SHARE_HMAC_KEY when set. See step 4 above.
    share_hmac_key: bytes | None = None

    @property
    def image_live(self) -> bool:
        return self.image_base_url is not None

    @property
    def audio_live(self) -> bool:
        return self.audio_base_url is not None

    @property
    def translate_live(self) -> bool:
        return self.translate_base_url is not None

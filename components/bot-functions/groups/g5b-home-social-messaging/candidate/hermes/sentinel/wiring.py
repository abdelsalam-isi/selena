"""Wiring notes: how this candidate attaches to the live trees.

NOTHING here touches a live file. This module is documentation +
thin, dependency-free adapter helpers the deploy track will call.
Read it as the install checklist (reviewer: verify each item).

Placement (Selena is frontend/interface ONLY; Hermes is backend):
- ``sentinel/`` (this package) lives in HERMES: ``<hermes>/sentinel/``
  next to ``tools/``. It is backend: gate, grants, vault, injection
  screening, AX browser, workspace, approval channel, quota, audit.
- The webapp files under ``candidate/webapp/`` are DISPLAY ONLY:
  ApprovalCard, surfaces (Artifacts/Feed/Ideas), workspace browser,
  Sentinel page. They render records and POST user decisions to the
  approval channel; they contain no policy, no secret handling, no
  gate logic.

Deploy order (all must hold; §36 first):
1. §36 FIX DEPLOYED FIRST. The §36 candidate (section36-leak-fix-
   20261110, round-2 PASS) must be live and re-proven by an I2/I3-style
   probe BEFORE any Sentinel-backed file/terminal action is enabled for
   normal users. Until then the gate's workspace check denies every
   file/terminal proposal for normal users (deny-all). Sentinel does not
   fix §36; it depends on it.
2. Owner superadmin identity: the §36 deploy needs SUPERADMIN_IDS from
   the owner's own /v1/auth/exchange (per REPORT2 §deploy; a NEW
   superadmin account ordered 2026-11-11 ~00:10 EET — the owner's own
   account is untouched). Sentinel inherits that identity resolution;
   it never invents one.
3. Per-user workspace provisioning: create
   ``/srv/selena-users/su_<safe>/workspace/{artifacts,feed,ideas,
   approvals,audit}`` 0700 for every ``su_*`` account (198 accounts per
   Master Plan §1.1). Provisioning script is a deploy-track deliverable,
   not this candidate.
4. Bind sites (code changes for the deploy track, sketched below):
   a. Gateway turn entry (``tui_gateway/prompt_turn.py`` next to the
      §36 binder): resolve the WS user's Workspace + Sentinel instance
      per turn; bind them to the turn's ContextVars (same pattern as
      §36 ``tools/user_scope.py``).
   b. api_server ``service.py`` ``_run_turn``: same binding.
   c. Tool dispatch: every tool call that can send / publish / spend /
      share / delete / run shell goes through ``sentinel.guard()``
      FIRST; the executor runs only on ALLOW with ``resolved_args``.
   d. Tool-output path: every tool/file/web result passes through
      ``injection.screen_output()`` before it enters the agent context;
      quarantined output is replaced by its fenced marker.
   e. Browser tool: replace the raw-page reader with
      ``browser_ax.prune_tree()`` over CDP accessibility snapshots;
      the live adapter must supply computed-style hints (``display``,
      ``opacity``, ``color``/``background``) or the snapshot is marked
      ``visibility_partial=True`` and colour-trick injections are an
      honest residual risk (REPORT.md §5).
   f. WS events: emit ``sentinel.approval_request`` (separate namespace
      from chat deltas) + a parked-turn record; ``message.complete``
      must NOT carry an approval's text (G7 fix is a prerequisite — a
      mis-assembled complete frame could quote another turn's approval).
   g. REST: ``POST /api/sentinel/approvals/:id/respond`` (settle only
      via ApprovalChannel.respond); ``GET /api/sentinel/approvals``;
      ``GET /api/artifacts|feed|ideas`` (per-user, workspace-backed).
5. Quota sentence check (mandatory, minutes): compare
   ``quota.FREE_HARD_BLOCK_MESSAGE`` byte-for-byte with the live
   authority gate's sentence (deployed ~00:12 EET 2026-11-11, 8/8
   cases proven). This candidate already carries the verified sentence
   from that track (``"الباقة المجانية لحد اليوم خلص، لو حابب تكمل معانا
   اشترك"`` — quota-authority-gate REPORT.md:202,463); the deploy check
   re-confirms it against the deployed gate. If they differ, the LIVE
   gate wins; correct this candidate.
6. Skill-search wiring: resolve the owner's term 'first lab' to a real
   source with him; wire both sources into
   ``skill_search_measure.measure_sources()`` on the deploy host and
   record the measured winner. Do NOT hard-code an assumption.
7. Pre-install gates (standing): restorable backup; quiet window (zero
   active sessions); disk above the 5 GiB floor; benchmark attempt 4
   NOT running (nothing live during attempt 4 — this whole candidate
   is built on copies only).
8. Post-install proofs owed (parent verifier, live browser): approval
   card renders in :3100 chat and settles a parked turn; timeout ->
   deny with structured failure card; injected approval sample creates
   no grant; cross-user file read refused; Artifacts/Feed/Ideas pages
   render per-user content only; Live Mode untouched (14-turn <2s
   re-proof if any release touches it).

What this candidate deliberately does NOT do:
- No end-to-end speech-to-text (P13 gap). Live Mode is preserved
  as-is; STT is a SEPARATE piece (REPORT.md §6).
- No persuasion module (Master Plan §7.2 item 7 — stays off until a
  separate explicit owner order).
- No 'always' grants for sensitive tools from chat replies.
- No live verification by this implementer (no browser tools, no live
  access; live outage note: /home/selena/.hermes/.env was unreadable
  ~00:12 EET, FIXED ~00:18 EET per MEMORY.md — still no live attempt).
"""

from __future__ import annotations


def workspace_roots_agree_with_user_scope(workspace_root: str,
                                          user_scope_roots: list) -> bool:
    """Deploy check: the Workspace root derivation must agree with the
    §36 ``tools.user_scope`` roots for the same user. If they disagree,
    STOP the install — two different jails is a leak."""
    return workspace_root in [str(r) for r in user_scope_roots]


def approval_event_name() -> str:
    """WS event namespace for approval requests — separate from chat."""
    return "sentinel.approval_request"


def approval_reply_event_name() -> str:
    return "sentinel.approval_reply"


def approval_rest_path(approval_id: str) -> str:
    return f"/api/sentinel/approvals/{approval_id}/respond"


DEPLOY_CHECKLIST = [
    "§36 fix deployed + I2/I3 re-proof (gate 1)",
    "superadmin identity from owner's own exchange (never a DB guess)",
    "per-user workspaces provisioned 0700 under /srv/selena-users",
    "quota sentence byte-compared with live authority gate",
    "'first lab' resolved with owner; skill sources measured, winner recorded",
    "backup + quiet window + disk >= 5 GiB + attempt 4 not running",
    "post-install live proofs by parent verifier (REPORT.md §7)",
]

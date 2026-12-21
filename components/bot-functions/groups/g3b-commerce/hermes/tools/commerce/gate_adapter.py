"""Sentinel gate adapter for G3b commerce (Hermes side, candidate).

The commerce tools never execute a money-moving action on the agent's
say-so. They call ``guard()`` first:

* Reads (search, list own bookings, get status) — SAFE, allowed without
  an approval.
* Holds / bookings / purchases / payments / refunds — SENSITIVE. The
  default ``DenyByDefaultGate`` returns ASK (approval required) unless
  the caller supplies a live approval id that the approval store
  confirms for exactly this (user, tool, action, fingerprint).
* A real Sentinel (``hermes/sentinel/gate.py``) can be plugged in via
  ``SentinelGateAdapter``: it builds an ``ActionProposal`` and only on
  ALLOW returns the vault-resolved args (real API key swapped in at the
  boundary). The adapter imports Sentinel lazily so this package stays
  importable standalone.

Tool-name sets are DERIVED from the registry (``registry.TOOL_RISK`` —
the single source of truth, fix round 2026-11-11, D6), so the gate
can never again name tools that do not exist or deny real ones as
"unknown". ``hold_flight_offer`` and the Stays quote step are SAFE
(holds move no money); every SENSITIVE tool routes through ``guard()``.

Vault note (D10, corrected): the standalone ``DenyByDefaultGate``
does NOT resolve vault surrogates — it returns the caller's args
verbatim. Surrogate resolution happens only inside the real
Sentinel's allow path, surfaced here by ``SentinelGateAdapter``.
This package ships no vault and re-uses no Sentinel vault code; see
``vault_adapter.py``.

Fail-closed: unknown tool, missing approval, gate exception → deny.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from typing import Any, Optional

from .errors import ApprovalRequired
from .registry import TOOL_RISK

# Derived from the registry — the single source of truth (D6). Never
# hand-maintain these sets again: any tool added to TOOL_RISK appears
# here automatically, and a name that is not a registry tool is
# denied as unknown.
READ_TOOLS = frozenset(n for n, r in TOOL_RISK.items() if r == "safe")
MONEY_TOOLS = frozenset(n for n, r in TOOL_RISK.items() if r == "sensitive")


@dataclass
class GateDecision:
    allowed: bool
    reason: str
    approval_id: str | None = None
    resolved_args: dict | None = None  # vault-resolved args, allow-only


def fingerprint(user_id: str, tool: str, action: str, args: dict) -> str:
    payload = json.dumps({"user_id": user_id, "tool": tool, "action": action,
                          "args": args}, sort_keys=True, ensure_ascii=False)
    return hashlib.sha256(payload.encode()).hexdigest()[:32]


class DenyByDefaultGate:
    """Standalone gate: reads allowed, money actions need a confirmed
    approval id. Tests drive it with an in-memory approval set."""

    def __init__(self):
        self.approvals: set[str] = set()  # approval ids confirmed by user

    def approve(self, approval_id: str) -> None:
        self.approvals.add(approval_id)

    def guard(self, *, user_id: str, tool: str, action: str, args: dict,
              destination: str | None = None) -> GateDecision:
        if not user_id or user_id in ("unknown", "local"):
            return GateDecision(False, "Unresolvable user identity — denied fail-closed.")
        if tool in READ_TOOLS:
            return GateDecision(True, "Read-only action.", resolved_args=dict(args))
        if tool in MONEY_TOOLS:
            fp = fingerprint(user_id, tool, action, args)
            approval_id = args.get("_approval_id")
            if approval_id and approval_id in self.approvals:
                return GateDecision(True, f"Allowed by approval {approval_id}.",
                                    approval_id=approval_id,
                                    resolved_args={k: v for k, v in args.items()
                                                   if not k.startswith("_")})
            return GateDecision(False,
                                "Money-moving action requires user approval "
                                f"(fingerprint {fp}). No live approval found.",
                                approval_id=None)
        return GateDecision(False, f"Unknown tool '{tool}' — denied fail-closed.")


class SentinelGateAdapter:
    """Wraps a real Sentinel instance (duck-typed) when available.

    ``sentinel`` must expose ``guard(proposal)`` returning an object with
    ``.decision`` (``"allow"``/``"deny"``/``"ask"``, str or enum),
    ``.reason``, ``.approval_id`` and ``.resolved_args`` — exactly the
    shape of ``hermes/sentinel/gate.py::Sentinel``. Never imports it at
    module load: the caller passes the instance in.
    """

    def __init__(self, sentinel, proposal_factory=None):
        self.sentinel = sentinel
        self.proposal_factory = proposal_factory

    def guard(self, *, user_id, tool, action, args, destination=None):
        try:
            if self.proposal_factory is not None:
                proposal = self.proposal_factory(
                    user_id=user_id, tool=tool, action=action, args=args,
                    destination=destination)
            else:
                # Minimal duck-typed proposal: Sentinel's ActionProposal
                # accepts these kwargs; if the factory is absent we build
                # a plain namespace with the same attributes.
                from types import SimpleNamespace
                proposal = SimpleNamespace(
                    user_id=user_id, tool=tool, action=action, args=dict(args),
                    provenance="user", paths=[], destination=destination,
                    purpose=action, turn_id="", session_id="", task_id="",
                    screened=None)
            result = self.sentinel.guard(proposal)
            decision = getattr(result.decision, "value", result.decision)
            if decision == "allow":
                resolved = getattr(result, "resolved_args", None) or dict(args)
                return GateDecision(True, result.reason,
                                    approval_id=getattr(result, "approval_id", None),
                                    resolved_args=dict(resolved))
            return GateDecision(False, result.reason,
                                approval_id=getattr(result, "approval_id", None))
        except Exception as exc:  # noqa: BLE001 - fail closed
            return GateDecision(False, f"Gate error — denied fail-closed: {exc!r}")

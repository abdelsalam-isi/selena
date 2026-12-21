"""Sentinel policy + risk assessment (Hermes side, candidate).

Risk levels follow the Muse/OpenMuse split by meaning:
- SAFE: reversible, local, no egress (read own files in workspace,
  web_search, remember, goals, contacts, list skills).
- MODERATE: reaches outside or changes state (web_fetch, browser,
  read_emails, python_execute on plain computation).
- SENSITIVE: hard to undo or externally visible (shell/terminal,
  send_email, send_message, purchase/payment, publish, share,
  delete, forget, skill save/remove — a skill is standing instructions
  the model will follow later, so writing one always asks).

Per-call ``assess()`` can RAISE the level for a particular call:
shell with ``rm -rf`` / ``sudo`` / ``curl | sh``; python_execute that
touches the network, spawns programs, reads env vars, deletes files or
reaches outside the workspace; web_fetch to a private/loopback address
is refused outright on every redirect hop (SSRF guard).
"""

from __future__ import annotations

import ipaddress
import re
from dataclasses import dataclass, field
from enum import Enum
from typing import Optional
from urllib.parse import urlparse


class Risk(str, Enum):
    SAFE = "safe"
    MODERATE = "moderate"
    SENSITIVE = "sensitive"


# Static risk per tool (the default; assess() may raise it per call).
TOOL_RISK: dict = {
    "read_file": Risk.SAFE,
    "search_files": Risk.SAFE,
    "web_search": Risk.SAFE,
    "remember": Risk.SAFE,
    "goals": Risk.SAFE,
    "contacts": Risk.SAFE,
    "skills_list": Risk.SAFE,
    "web_fetch": Risk.MODERATE,
    "browser": Risk.MODERATE,
    "read_emails": Risk.MODERATE,
    "python_execute": Risk.MODERATE,
    "write_file": Risk.MODERATE,
    "send_email": Risk.SENSITIVE,
    "send_message": Risk.SENSITIVE,
    "purchase": Risk.SENSITIVE,
    "payment": Risk.SENSITIVE,
    "publish": Risk.SENSITIVE,
    "share": Risk.SENSITIVE,
    "delete_file": Risk.SENSITIVE,
    "forget": Risk.SENSITIVE,
    "skill_save": Risk.SENSITIVE,
    "skill_remove": Risk.SENSITIVE,
    "shell": Risk.SENSITIVE,
    "terminal": Risk.SENSITIVE,
}

_SHELL_DANGEROUS = re.compile(
    r"(rm\s+-rf|sudo\b|curl\s+.*\|\s*(sh|bash)|wget\s+.*\|\s*(sh|bash)|"
    r"mkfs\b|dd\s+.*of=/dev|:\(\)\s*\{|chmod\s+-R\s+777|> *\/dev\/)",
    re.IGNORECASE)
_ENV_READ = re.compile(r"(os\.environ|getenv|AWS_|OPENAI_|ANTHROPIC_|\$[A-Z_]*KEY|\$[A-Z_]*TOKEN)", re.IGNORECASE)
_NETWORK_CODE = re.compile(r"(socket|urllib|requests\.|httpx|fetch\(|XMLHttpRequest|subprocess|os\.system|Popen)", re.IGNORECASE)


def _url_is_private_or_loopback(url: str) -> bool:
    try:
        host = urlparse(url).hostname or ""
        ip = ipaddress.ip_address(host)
        return ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved
    except ValueError:
        # Hostname, not a literal IP: refuse only known-internal names here;
        # DNS-rebinding is handled by the executor re-checking per hop
        # (see browser_ax.py); a hostname is not auto-refused.
        return host.lower() in ("localhost", "metadata.google.internal")


def assess_risk(tool: str, args: dict, destination: Optional[str] = None) -> Risk:
    """Per-call risk. Unknown tool -> SENSITIVE (fail-closed: the gate
    asks at minimum; DENY_TOOLS in gate.py deny outright)."""
    risk = TOOL_RISK.get(tool)
    if risk is None:
        return Risk.SENSITIVE
    text = " ".join(str(v) for v in args.values())
    if tool in ("shell", "terminal"):
        if _SHELL_DANGEROUS.search(text):
            return Risk.SENSITIVE
    if tool == "python_execute":
        if _ENV_READ.search(text) or _NETWORK_CODE.search(text):
            return Risk.SENSITIVE
    if tool == "web_fetch" and destination:
        if _url_is_private_or_loopback(destination):
            return Risk.SENSITIVE
    if tool == "write_file":
        # Writing outside the workspace is denied by the workspace check
        # first; writing a skill/executable inside it is sensitive.
        path = str(args.get("path", ""))
        if path.endswith((".py", ".sh", "SKILL.md")):
            return Risk.SENSITIVE
    return risk

def is_private_url(url: str) -> bool:
    return _url_is_private_or_loopback(url)


@dataclass
class Rule:
    """One policy rule: first matching rule wins (like OpenMuse)."""
    tool: str  # glob, "*" for any tool
    match: dict = field(default_factory=dict)  # arg name -> glob
    action: str = "ask"  # allow | deny | ask


def _glob_match(pattern: str, value: str) -> bool:
    import fnmatch
    return fnmatch.fnmatchcase(str(value), pattern)


@dataclass
class Policy:
    """Decision order: deny_tools (gate.py) -> rules -> always_allow /
    always_ask -> taint -> risk. This object holds rules + standing
    lists only; taint lives on the Sentinel instance."""
    rules: list = field(default_factory=list)
    always_allow_tools: set = field(default_factory=set)
    always_ask_tools: set = field(default_factory=set)
    deny_tools: set = field(default_factory=set)

    @classmethod
    def default(cls) -> "Policy":
        return cls(
            always_allow_tools={"read_file", "search_files", "web_search"},
            always_ask_tools={"send_email", "send_message", "purchase",
                              "publish", "share", "delete_file"},
        )

    def match(self, tool: str, args: dict) -> Optional[str]:
        for rule in self.rules:
            if rule.tool != "*" and rule.tool != tool:
                continue
            if all(_glob_match(pat, args.get(k, "")) for k, pat in rule.match.items()):
                return rule.action
        return None

    def always_allow(self, tool: str) -> bool:
        return tool in self.always_allow_tools

    def always_ask(self, tool: str) -> bool:
        return tool in self.always_ask_tools

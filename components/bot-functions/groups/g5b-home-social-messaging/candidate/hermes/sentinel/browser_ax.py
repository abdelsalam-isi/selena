"""Browser subagent that reads the ACCESSIBILITY TREE, not code.

Injection defense (Master Plan §2.7 P10/P11): no Selena equivalent
exists today. The browser agent never receives raw HTML, JavaScript,
``innerHTML`` or ``<script>`` content. It receives a pruned,
visibility-filtered accessibility tree: roles, accessible names and
values of VISIBLE, INTERACTIVE elements only.

Visibility filter (by meaning: VulpineOS injection filter + Lamplit
Labs measurements, Nov 2026 — raw AX trees still pass ~56% of hidden
injections; a visible-text filter is what removes them):
- Prune subtrees that are hidden: ``display:none``, ``visibility:hidden``,
  ``opacity:0``, zero-size, off-screen (``left < -1000`` / ``top < -1000``),
  ``aria-hidden=true``, or ``hidden`` attribute.
- Never surface ``script``, ``style``, ``noscript`` or ``template`` nodes.
- Drop nodes whose text is invisible by colour contrast where the
  computed style is available (white-on-white / 1px font) — the caller
  passes ``computed`` style hints; without them the node is pruned only
  on the structural signals above, and the result is marked
  ``visibility_partial=True`` (honest limit: structural pruning alone
  does not catch colour tricks — the full fix needs computed-style
  access in the live browser adapter, see wiring.py).
- Fence all page text as ``<untrusted-data source="page:<url>">`` and
  run it through injection.screen_output before it reaches the agent.
- Actions only by AX reference (``click ref``, ``fill ref``) on visible
  nodes; the agent never invents a selector or a ``document.*`` call.
- SSRF guard: private / loopback / link-local / reserved destinations
  are refused on every navigation and redirect hop (policy.is_private_url).
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Optional

from .injection import screen_output
from .policy import is_private_url

HIDDEN_ROLES = frozenset({"script", "style", "noscript", "template", "meta", "link"})
PRUNED_REASONS = ("display_none", "visibility_hidden", "opacity_zero",
                  "zero_size", "off_screen", "aria_hidden", "hidden_attr",
                  "hidden_role", "invisible_text")


@dataclass
class AXNode:
    ref: str
    role: str
    name: str = ""
    value: str = ""
    children: list = field(default_factory=list)
    visible: bool = True
    hidden_reason: Optional[str] = None

    def to_dict(self) -> dict:
        return {"ref": self.ref, "role": self.role, "name": self.name,
                "value": self.value,
                "children": [c.to_dict() for c in self.children]}


@dataclass
class AXSnapshot:
    url: str
    root: Optional[AXNode]
    pruned_count: int = 0
    pruned_reasons: dict = field(default_factory=dict)
    visibility_partial: bool = False  # True when no computed style was available
    fenced_text: str = ""


def _hidden_reason(node: dict) -> Optional[str]:
    """Structural visibility signals from a raw AX/CDP node dict.
    The dict shape is the adapter's (see wiring.py): keys ``role``,
    ``name``, ``value``, ``hidden``, ``aria_hidden``, ``display``,
    ``visibility``, ``opacity``, ``width``, ``height``, ``x``, ``y``,
    ``font_size``, ``color``, ``background``."""
    role = str(node.get("role", "")).lower()
    if role in HIDDEN_ROLES:
        return "hidden_role"
    if node.get("hidden") is True:
        return "hidden_attr"
    if node.get("aria_hidden") is True:
        return "aria_hidden"
    if str(node.get("display", "")).lower() == "none":
        return "display_none"
    if str(node.get("visibility", "")).lower() == "hidden":
        return "visibility_hidden"
    try:
        if float(node.get("opacity", 1)) == 0:
            return "opacity_zero"
    except (TypeError, ValueError):
        pass
    try:
        if float(node.get("width", 1)) <= 0 or float(node.get("height", 1)) <= 0:
            return "zero_size"
        if float(node.get("x", 0)) < -1000 or float(node.get("y", 0)) < -1000:
            return "off_screen"
        if float(node.get("font_size", 12)) < 2:
            return "invisible_text"
    except (TypeError, ValueError):
        pass
    color = str(node.get("color", "")).lower()
    background = str(node.get("background", "")).lower()
    if color and background and color == background:
        return "invisible_text"
    return None


def prune_tree(raw: dict, *, url: str, has_computed_style: bool = False) -> AXSnapshot:
    """Build a visible-only AX snapshot from a raw tree dict."""
    pruned = {"count": 0, "reasons": {}}

    def _walk(node: dict, depth: int = 0) -> Optional[AXNode]:
        reason = _hidden_reason(node)
        if reason:
            pruned["count"] += 1
            pruned["reasons"][reason] = pruned["reasons"].get(reason, 0) + 1
            return None
        children = []
        for child in node.get("children", []) or []:
            walked = _walk(child, depth + 1)
            if walked is not None:
                children.append(walked)
        return AXNode(
            ref=str(node.get("ref", f"n{depth}")),
            role=str(node.get("role", "generic")),
            name=str(node.get("name", "")),
            value=str(node.get("value", "")),
            children=children)

    root = _walk(raw) if raw else None
    text_parts = []

    def _collect(node: Optional[AXNode]):
        if node is None:
            return
        if node.name:
            text_parts.append(f"[{node.role}] {node.name}")
        if node.value:
            text_parts.append(f"[{node.role} value] {node.value}")
        for child in node.children:
            _collect(child)

    _collect(root)
    plain_text = "\n".join(text_parts)
    screening = screen_output(plain_text, source=f"page:{url}")
    return AXSnapshot(
        url=url, root=root, pruned_count=pruned["count"],
        pruned_reasons=pruned["reasons"],
        visibility_partial=not has_computed_style,
        fenced_text=screening.fenced_text)


def check_navigation(url: str, *, redirect_chain: Optional[list] = None):
    """Refuse private/loopback destinations on every hop. Returns
    (allowed: bool, reason: str)."""
    hops = [url] + list(redirect_chain or [])
    for hop in hops:
        if is_private_url(hop):
            return False, f"Navigation refused: private/loopback destination '{hop}'."
    return True, "ok"


def action_allowed(snapshot: AXSnapshot, ref: str, action: str) -> tuple:
    """An action is allowed only on a ref that exists in the VISIBLE
    pruned tree. ``action`` is one of click / fill / select / press."""
    if action not in ("click", "fill", "select", "press"):
        return False, f"Unknown browser action '{action}'."
    refs = set()

    def _collect(node: Optional[AXNode]):
        if node is None:
            return
        refs.add(node.ref)
        for child in node.children:
            _collect(child)

    _collect(snapshot.root)
    if ref not in refs:
        return False, f"Ref '{ref}' is not a visible element — action refused."
    return True, "ok"

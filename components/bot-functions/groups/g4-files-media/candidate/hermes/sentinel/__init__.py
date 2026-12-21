"""Sentinel pieces shipped with the G4 candidate (de-linked copies).

Only the two modules G4 depends on are shipped here:
``workspace.py`` (per-user workspace isolation) and ``vault.py``
(``{{vault:NAME:xxxx}}`` surrogates). The full Sentinel package
(gate/grants/approval_channel/...) lives in its own candidate tree
(``parallel/sentinel-surfaces/candidate/hermes/sentinel/``) and is NOT
duplicated here — this __init__ intentionally does NOT re-export it,
so importing G4 never pulls the gate in.

Both files are plain ``cp`` copies (no --link); hardlink scan in
REPORT.md proves no shared inodes with the foundation tree.
"""

from .vault import Vault  # noqa: F401  (re-exported for convenience)
from .workspace import Workspace, WorkspaceRefusal, safe_dirname  # noqa: F401

__all__ = ["Vault", "Workspace", "WorkspaceRefusal", "safe_dirname"]

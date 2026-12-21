"""GitHub connector (Hermes side, candidate, G3a).

Provider surface (GitHub REST API, version 2022-11-28, raw ``requests``-
style calls through the shared transport — no PyGithub dependency):
- ``GET /user/repos`` — the user's repositories.
- ``GET /repos/{owner}/{repo}/issues`` — list issues.
- ``POST /repos/{owner}/{repo}/issues`` — WRITE, guard-gated
  (``github.create_issue``). A write to somebody else's repo is still
  the user's own token doing it — the token's own scopes decide what is
  possible; this connector never escalates beyond the token.
- ``GET /repos/{owner}/{repo}/contents/{path}`` — read a file (base64
  content decoded, capped) or list a directory.
- ``GET /repos/{owner}/{repo}`` — repo metadata.

Auth: one vault token per user (OAuth App token from the connect flow,
or a fine-grained PAT with contents+issues read and issues write).
Headers on every call: ``Authorization: Bearer <token>`` (resolved at
the boundary), ``Accept: application/vnd.github+json``,
``X-GitHub-Api-Version: 2022-11-28``.

Rate limits: authenticated 5,000 req/hour. A 403/429 with
``X-RateLimit-Remaining: 0`` surfaces as ``rate_limited`` (retryable)
with the reset time; other 403s are ``provider_error`` (usually a scope
problem — the token lacks the permission, not a Selena bug).
"""

from __future__ import annotations

import base64
import urllib.parse

from .base import GitHubApiConnector
from .errors import ConnectorError

BASE = "https://api.github.com"
MAX_FILE_BYTES = 256 * 1024  # file bodies returned to the agent are capped


def _repo_path(owner: str, repo: str) -> str:
    for name, value in (("owner", owner), ("repo", repo)):
        if not value or not isinstance(value, str) or "/" in value:
            raise ConnectorError("invalid_args", f"'{name}' is required and must not contain '/'.")
    return f"{owner}/{repo}"


class GitHubConnector(GitHubApiConnector):
    service = "github"

    # -- read -------------------------------------------------------------
    def list_repos(self, max_results: int = 10) -> dict:
        data = self._check(self._request(
            "GET", f"{BASE}/user/repos?per_page={self._clamp_limit(max_results)}&sort=updated"))
        return {"repos": [self._public_repo(r) for r in data] if isinstance(data, list) else []}

    def get_repo(self, owner: str, repo: str) -> dict:
        data = self._check(self._request("GET", f"{BASE}/repos/{_repo_path(owner, repo)}"))
        return {"repo": self._public_repo(data)}

    def list_issues(self, owner: str, repo: str, state: str = "open",
                    max_results: int = 10) -> dict:
        if state not in ("open", "closed", "all"):
            raise ConnectorError("invalid_args", "state must be open, closed, or all.")
        params = urllib.parse.urlencode({"state": state,
                                         "per_page": self._clamp_limit(max_results)})
        data = self._check(self._request(
            "GET", f"{BASE}/repos/{_repo_path(owner, repo)}/issues?{params}"))
        return {"issues": [self._public_issue(i) for i in data] if isinstance(data, list) else []}

    def get_file(self, owner: str, repo: str, path: str, ref: str | None = None) -> dict:
        if not path or not isinstance(path, str):
            raise ConnectorError("invalid_args", "path is required.")
        query = f"?ref={urllib.parse.quote(ref, safe='')}" if ref else ""
        url = (f"{BASE}/repos/{_repo_path(owner, repo)}/contents/"
               f"{urllib.parse.quote(path.strip('/'), safe='/')}{query}")
        resp = self._request("GET", url)
        if resp.status == 404:
            raise ConnectorError("not_found", "File or directory not found.", status=404)
        data = self._check(resp)
        if isinstance(data, list):  # directory listing
            return {"type": "dir", "path": path,
                    "entries": [{"name": e.get("name"), "type": e.get("type"),
                                 "path": e.get("path"), "size": e.get("size")}
                                for e in data]}
        if data.get("type") != "file":
            raise ConnectorError("provider_error", "Unsupported content type from GitHub.")
        try:
            # GitHub wraps base64 with newlines; strip whitespace, then
            # decode strictly so malformed content is caught.
            content = "".join(str(data.get("content", "")).split())
            raw = base64.b64decode(content, validate=True)
        except Exception:
            # m9: malformed base64 from the provider is a provider
            # error, not a raw binascii.Error escaping the connector.
            raise ConnectorError("provider_error",
                                 "GitHub returned malformed file content.")
        truncated = len(raw) > MAX_FILE_BYTES
        return {"type": "file", "path": data.get("path"), "sha": data.get("sha"),
                "size": data.get("size"), "truncated": truncated,
                "content": raw[:MAX_FILE_BYTES].decode("utf-8", errors="replace")}

    # -- write (guard-gated) ----------------------------------------------
    def create_issue(self, owner: str, repo: str, title: str, *,
                     body: str | None = None, labels: list | None = None) -> dict:
        if not title or not isinstance(title, str):
            raise ConnectorError("invalid_args", "title is required.")
        if labels is not None and (not isinstance(labels, list) or
                                   any(not isinstance(lb, str) for lb in labels)):
            raise ConnectorError("invalid_args", "labels must be a list of strings.")
        full = _repo_path(owner, repo)
        self._require_write_allowed("github.create_issue", full,
                                    purpose=f"Create issue '{title[:80]}'")
        payload: dict = {"title": title}
        if body:
            payload["body"] = body
        if labels:
            payload["labels"] = labels
        data = self._check(self._request("POST", f"{BASE}/repos/{full}/issues",
                                         json_body=payload), ok_statuses=(200, 201))
        return {"issue": self._public_issue(data)}

    # -- shaping -----------------------------------------------------------
    @staticmethod
    def _public_repo(repo: dict) -> dict:
        return {"full_name": repo.get("full_name"), "name": repo.get("name"),
                "private": repo.get("private"), "description": repo.get("description"),
                "html_url": repo.get("html_url"), "updated_at": repo.get("updated_at")}

    @staticmethod
    def _public_issue(issue: dict) -> dict:
        user = issue.get("user") or {}
        return {"number": issue.get("number"), "title": issue.get("title"),
                "state": issue.get("state"),
                "labels": [lb.get("name") for lb in issue.get("labels", [])],
                "author": user.get("login"), "html_url": issue.get("html_url"),
                "created_at": issue.get("created_at")}

#!/usr/bin/env python3
"""TEST-ONLY stub of the Hermes dashboard auth contract, for the
candidate's PROD auth path only. Implements exactly two endpoints
the web app's resolveUser() calls:
  GET /api/auth/me          -> {user_id, display_name, role} or 401
  GET /api/abdelsalam/quota -> {plan, usesLeft, daily, credits} or 401
Identity comes from a test cookie value (hermes_session_at=<user>);
no real session, no model, no engine. Never used against production.
"""
import json
from http.server import BaseHTTPRequestHandler, HTTPServer

import re
USERS = {"bf-prod-a": "Prod A", "bf-prod-b": "Prod B"}

def _display(v):
    if v in USERS:
        return USERS[v]
    # Any other bf-* test identity is accepted as its own user.
    return v if re.fullmatch(r"bf-[a-z0-9-]+", v or "") else None

class H(BaseHTTPRequestHandler):
    def _user(self):
        cookie = self.headers.get("Cookie", "")
        for part in cookie.split(";"):
            part = part.strip()
            if part.startswith("hermes_session_at="):
                v = part.split("=", 1)[1]
                if _display(v) is not None:
                    return v
        return None

    def _send(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        u = self._user()
        if self.path == "/api/auth/me":
            if not u:
                self._send(401, {"error": "unauthorized"})
            else:
                self._send(200, {"user_id": u, "display_name": _display(u), "role": "user"})
        elif self.path == "/api/abdelsalam/quota":
            if not u:
                self._send(401, {"error": "unauthorized"})
            else:
                self._send(200, {"plan": "free", "usesLeft": 10,
                                 "daily": {"remaining": 10}, "credits": {"balance": 0}})
        else:
            self._send(404, {"error": "not found"})

    def log_message(self, *a):
        pass

HTTPServer(("127.0.0.1", 18661), H).serve_forever()

#!/usr/bin/env python3
"""student_mcp_server.py — student-data MCP server ("بياناتي الدراسية").

STAGING ONLY. Pure Python stdlib, no network, no credentials, no Shiori
code (mechanism only, per IDEAS.md §4).

Speaks JSON-RPC 2.0 over stdio, newline-delimited (one JSON message per
line, the standard MCP stdio transport):

    initialize      -> protocol version + capabilities + server info
    tools/list      -> the seven tools, Arabic-first descriptions
    tools/call      -> run one tool; result or isError (Arabic message)
    ping            -> {}

Errors follow JSON-RPC 2.0: -32700 parse error, -32600 invalid request,
-32601 method not found, -32602 invalid params / unknown tool,
-32603 internal error. Tool-level failures (bad rating, foreign card,
no quiz bank for a deck, ...) are returned as a normal result with
isError=true and an Arabic message — never a traceback, never another
user's data. All logging goes to stderr; stdout is the protocol channel
and must carry JSON only.

Configuration (flags win over env vars; the DB paths have NO defaults
on purpose — a default must never point at the proof DBs, because
record_rating WRITES to the FSRS DB):

    --fsrs-dir  / --exam-dir   staged trees (default: the host staging
                               trees under /srv/selena-data/tmp/)
    --fsrs-db   / --exam-db    SQLite paths (required, or env
                               STUDENT_MCP_FSRS_DB / STUDENT_MCP_EXAM_DB)
    --exam-dates               JSON object: deck name -> exam date
                               (ISO date/datetime; env STUDENT_MCP_EXAM_DATES)

Usage (staging, on the host):
    python3 student_mcp_server.py --fsrs-db /path/to/cards.db \
        --exam-db /path/to/exams.db
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import traceback
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from study_data import StudyData  # noqa: E402

PROTOCOL_VERSION = "2024-11-05"
SERVER_NAME = "student-data"
SERVER_VERSION = "0.1.1-staging"

DEFAULT_FSRS_DIR = "/srv/selena-data/tmp/fsrs-20261117"
DEFAULT_EXAM_DIR = "/srv/selena-data/tmp/exam-mode-20261117"

# Tool name -> (StudyData method, Arabic-first description, input schema)
TOOLS = {
    "list_due_cards": (
        "list_due_cards",
        "الكروت المستحقة النهاردة: المراجعات الأول وبعدين الجديدة "
        "(20 جديدة في اليوم كحد أقصى). بيرجع السؤال بس من غير الإجابة.",
        {
            "type": "object",
            "properties": {
                "user_id": {"type": "string",
                            "description": "معرّف المستخدم (إجباري)"},
                "deck": {"type": "string",
                         "description": "اسم المجموعة (اختياري)"},
                "limit": {"type": "integer",
                          "description": "أقصى عدد كروت يرجع (اختياري)"},
            },
            "required": ["user_id"],
            "additionalProperties": False,
        },
    ),
    "get_weak_topics": (
        "get_weak_topics",
        "تقرير نقاط ضعفك: المواضيع مترتبة من الأضعف للأقوى، وذاكر إيه "
        "الأول، وقايمة النهاردة.",
        {
            "type": "object",
            "properties": {
                "user_id": {"type": "string",
                            "description": "معرّف المستخدم (إجباري)"},
            },
            "required": ["user_id"],
            "additionalProperties": False,
        },
    ),
    "get_exam_history": (
        "get_exam_history",
        "امتحاناتك اللي فاتت ودرجاتك في كل موضوع.",
        {
            "type": "object",
            "properties": {
                "user_id": {"type": "string",
                            "description": "معرّف المستخدم (إجباري)"},
            },
            "required": ["user_id"],
            "additionalProperties": False,
        },
    ),
    "get_exam_countdown": (
        "get_exam_countdown",
        "العد التنازلي للامتحان: ميعاد كل امتحان والوقت الفاضل عليه.",
        {
            "type": "object",
            "properties": {
                "user_id": {"type": "string",
                            "description": "معرّف المستخدم (إجباري)"},
            },
            "required": ["user_id"],
            "additionalProperties": False,
        },
    ),
    "get_daily_plan": (
        "get_daily_plan",
        "خطتك النهاردة من بياناتك الحقيقية: الكروت المستحقة وأضعف "
        "موضوع الأول والامتحان الجاي.",
        {
            "type": "object",
            "properties": {
                "user_id": {"type": "string",
                            "description": "معرّف المستخدم (إجباري)"},
            },
            "required": ["user_id"],
            "additionalProperties": False,
        },
    ),
    "record_rating": (
        "record_rating",
        "قيّم كارت من 1 لـ 4 (1 تاني، 2 صعب، 3 كويس، 4 سهل) — بيحدّث "
        "ميعاد مراجعته الجاي.",
        {
            "type": "object",
            "properties": {
                "user_id": {"type": "string",
                            "description": "معرّف المستخدم (إجباري)"},
                "card_id": {"type": "string",
                            "description": "معرّف الكارت (إجباري)"},
                "rating": {"type": "integer",
                           "description": "التقييم من 1 لـ 4 (إجباري)"},
            },
            "required": ["user_id", "card_id", "rating"],
            "additionalProperties": False,
        },
    ),
    "start_exam_session": (
        "start_exam_session",
        "ابدأ امتحان تجريبي موقوت من بنك الأسئلة: أسئلة اختياري "
        "ومقالي من غير الإجابات.",
        {
            "type": "object",
            "properties": {
                "user_id": {"type": "string",
                            "description": "معرّف المستخدم (إجباري)"},
                "deck": {"type": "string",
                         "description": "اسم المجموعة (اختياري)"},
                "duration_min": {"type": "integer",
                                 "description": "مدة الامتحان بالدقايق "
                                                "(افتراضي 60)"},
            },
            "required": ["user_id"],
            "additionalProperties": False,
        },
    ),
}


def _log(message: str) -> None:
    print(f"[student-mcp] {message}", file=sys.stderr, flush=True)


def _parse_exam_dates(raw: str | None) -> dict:
    if not raw:
        return {}
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        raise ValueError("--exam-dates must be a JSON object")
    if not isinstance(parsed, dict):
        raise ValueError("--exam-dates must be a JSON object")
    return parsed


def build_study_data(args) -> StudyData:
    fsrs_dir = args.fsrs_dir or os.environ.get(
        "STUDENT_MCP_FSRS_DIR", DEFAULT_FSRS_DIR)
    exam_dir = args.exam_dir or os.environ.get(
        "STUDENT_MCP_EXAM_DIR", DEFAULT_EXAM_DIR)
    fsrs_db = args.fsrs_db or os.environ.get("STUDENT_MCP_FSRS_DB")
    exam_db = args.exam_db or os.environ.get("STUDENT_MCP_EXAM_DB")
    exam_dates_raw = args.exam_dates or os.environ.get(
        "STUDENT_MCP_EXAM_DATES")
    if not fsrs_db:
        raise ValueError(
            "fsrs_db is required: pass --fsrs-db or set STUDENT_MCP_FSRS_DB")
    if not exam_db:
        raise ValueError(
            "exam_db is required: pass --exam-db or set STUDENT_MCP_EXAM_DB")
    return StudyData(
        fsrs_dir=fsrs_dir,
        exam_dir=exam_dir,
        fsrs_db=fsrs_db,
        exam_db=exam_db,
        exam_dates=_parse_exam_dates(exam_dates_raw),
    )


# F4 fix: keys stripped from the wire payload (structuredContent and
# the JSON text). The internal StudyData dicts still carry the full
# numbers (tests / debugging use them), but the chat-facing payload
# must not ship FSRS internals or echo the user id — DESIGN.md says
# no technical terms on user-facing surfaces, and an MCP client
# renders structuredContent. Plain counts (cards, due, totals,
# scores) and dates stay: they are what the student reads.
_WIRE_BLOCKED_KEYS = frozenset({
    "user_id",          # echo of the caller's id
    "stability", "retrievability", "mean_retrievability",
    "difficulty", "state", "reps", "lapses",
    "need", "again_rate", "hard_share",  # weak-topic internals
})


def _sanitize_wire_payload(value):
    """Recursively drop _WIRE_BLOCKED_KEYS from a tool result before
    it goes on the wire. Dicts/lists are rebuilt; scalars pass through."""
    if isinstance(value, dict):
        return {k: _sanitize_wire_payload(v)
                for k, v in value.items()
                if k not in _WIRE_BLOCKED_KEYS}
    if isinstance(value, list):
        return [_sanitize_wire_payload(v) for v in value]
    return value


class McpServer:
    """JSON-RPC 2.0 dispatcher over stdio (newline-delimited JSON)."""

    def __init__(self, data: StudyData) -> None:
        self.data = data

    # -- response helpers ---------------------------------------------------

    @staticmethod
    def _result(request_id, result: dict) -> dict:
        return {"jsonrpc": "2.0", "id": request_id, "result": result}

    @staticmethod
    def _error(request_id, code: int, message: str) -> dict:
        return {"jsonrpc": "2.0", "id": request_id,
                "error": {"code": code, "message": message}}

    @staticmethod
    def _tool_error_text(exc: Exception) -> str:
        # User-facing Arabic message only; the traceback goes to stderr.
        _log(f"tool error: {exc!r}")
        traceback.print_exc(file=sys.stderr)
        return str(exc) or "حصل خطأ — حاول تاني."

    # -- methods ------------------------------------------------------------

    def handle_initialize(self, request_id, params: dict) -> dict:
        return self._result(request_id, {
            "protocolVersion": PROTOCOL_VERSION,
            "capabilities": {"tools": {"listChanged": False}},
            "serverInfo": {"name": SERVER_NAME, "version": SERVER_VERSION},
        })

    def handle_tools_list(self, request_id, params: dict) -> dict:
        tools = [{
            "name": name,
            "description": desc,
            "inputSchema": schema,
        } for name, (_method, desc, schema) in TOOLS.items()]
        return self._result(request_id, {"tools": tools})

    def handle_tools_call(self, request_id, params: dict) -> dict:
        if not isinstance(params, dict):
            return self._error(request_id, -32602,
                               "tools/call needs an object with name + arguments")
        name = params.get("name")
        arguments = params.get("arguments") or {}
        if name not in TOOLS:
            return self._error(request_id, -32602,
                               f"unknown tool: {name!r}")
        if not isinstance(arguments, dict):
            return self._error(request_id, -32602,
                               "tool arguments must be an object")
        method_name = TOOLS[name][0]
        schema = TOOLS[name][2]
        # F3 fix: enforce the schema the server advertises. The schema
        # declares additionalProperties: false, so an unexpected field
        # must be rejected HERE with an accurate message — the old code
        # let it through to the method, where it raised TypeError and
        # the client got the opposite of the truth ("data incomplete").
        # Missing required fields get their own accurate message too,
        # instead of falling through to the TypeError branch.
        allowed = set(schema.get("properties", {}))
        unknown = sorted(set(arguments) - allowed)
        if unknown:
            fields = "، ".join(f"«{f}»" for f in unknown)
            return self._result(request_id, {
                "content": [{"type": "text",
                             "text": f"في حقل مش معروف في الطلب: {fields} "
                                     "— راجع الحقول المسموحة للأداة دي."}],
                "isError": True,
            })
        missing = [f for f in schema.get("required", [])
                   if f not in arguments]
        if missing:
            fields = "، ".join(f"«{f}»" for f in missing)
            return self._result(request_id, {
                "content": [{"type": "text",
                             "text": f"في حقل مطلوب ناقص: {fields}."}],
                "isError": True,
            })
        try:
            result = getattr(self.data, method_name)(**arguments)
        except TypeError as exc:
            # Should not happen after the checks above; if it does, say
            # the arguments don't match the tool — not "data incomplete".
            _log(f"tool call {name}: bad arguments: {exc!r}")
            return self._result(request_id, {
                "content": [{"type": "text",
                             "text": "الوسائط اللي اتبعتت مش مطابقة "
                                     "لتعريف الأداة — راجع الحقول "
                                     "المطلوبة."}],
                "isError": True,
            })
        except Exception as exc:  # noqa: BLE001 — tool errors are data
            return self._result(request_id, {
                "content": [{"type": "text",
                             "text": self._tool_error_text(exc)}],
                "isError": True,
            })
        # F4 fix: the wire payload is the sanitised view — no FSRS
        # internals, no user_id echo — in structuredContent AND in the
        # JSON text (the old text was a dump of the full result).
        public = _sanitize_wire_payload(result)
        return self._result(request_id, {
            "content": [{"type": "text",
                         "text": json.dumps(public, ensure_ascii=False)}],
            "structuredContent": public,
            "isError": False,
        })

    def handle_ping(self, request_id, params: dict) -> dict:
        return self._result(request_id, {})

    # -- dispatch -----------------------------------------------------------

    def handle_message(self, message) -> dict | None:
        """One decoded JSON value -> response dict, or None for
        notifications (no id) and for messages that get no reply."""
        if not isinstance(message, dict):
            return self._error(None, -32600, "request must be a JSON object")
        method = message.get("method")
        request_id = message.get("id")
        is_notification = "id" not in message
        params = message.get("params") or {}
        if not isinstance(params, dict):
            if not is_notification:
                return self._error(request_id, -32602,
                                   "params must be an object")
            return None
        if not isinstance(method, str):
            if not is_notification:
                return self._error(request_id, -32600,
                                   "request needs a method string")
            return None
        if method == "initialize":
            return self.handle_initialize(request_id, params)
        if method == "tools/list":
            return self.handle_tools_list(request_id, params)
        if method == "tools/call":
            return self.handle_tools_call(request_id, params)
        if method == "ping":
            return self.handle_ping(request_id, params)
        if method.startswith("notifications/"):
            # Notifications (e.g. notifications/initialized) get no reply.
            return None
        if is_notification:
            return None
        return self._error(request_id, -32601, f"method not found: {method}")

    def serve(self, infile, outfile) -> int:
        for line in infile:
            line = line.strip()
            if not line:
                continue
            try:
                message = json.loads(line)
            except json.JSONDecodeError:
                response = self._error(None, -32700, "parse error")
                outfile.write(json.dumps(response, ensure_ascii=False) + "\n")
                outfile.flush()
                continue
            try:
                response = self.handle_message(message)
            except Exception:  # noqa: BLE001 — never die on one message
                traceback.print_exc(file=sys.stderr)
                response = self._error(message.get("id"), -32603,
                                       "internal error")
            if response is not None:
                outfile.write(json.dumps(response, ensure_ascii=False) + "\n")
                outfile.flush()
        return 0


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(
        description="Student-data MCP server (staging only)")
    parser.add_argument("--fsrs-dir", default=None)
    parser.add_argument("--exam-dir", default=None)
    parser.add_argument("--fsrs-db", default=None)
    parser.add_argument("--exam-db", default=None)
    parser.add_argument("--exam-dates", default=None,
                        help="JSON object: deck name -> exam date")
    args = parser.parse_args(argv)
    try:
        data = build_study_data(args)
    except (ValueError, FileNotFoundError, ImportError) as exc:
        print(f"student-mcp: cannot start: {exc}", file=sys.stderr)
        return 2
    _log(f"started: fsrs_db={data.fsrs_db} exam_db={data.exam_db}")
    server = McpServer(data)
    try:
        return server.serve(sys.stdin, sys.stdout)
    finally:
        data.close()


if __name__ == "__main__":
    raise SystemExit(main())

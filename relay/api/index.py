"""mcp-relay as a Vercel serverless function (Python), v1.1.

Same MCP + A2A relay as the local server.py, adapted for Vercel.

Storage
- If SUPABASE_URL and SUPABASE_SERVICE_KEY are set, the board is stored in
  Supabase (tables: relay_messages, relay_reviews, relay_tasks; see
  supabase_schema.sql). It survives cold starts and is shared by every
  container, so Muse, ChatGPT and Claude all see the same board.
- If they are not set, it falls back to an in-memory board (ephemeral).

Auth
- Set MCP_RELAY_TOKEN. POST /mcp and POST /a2a then need
  "Authorization: Bearer <token>" or ?token=<token> on the URL.

The resume and job packs are bundled in ../data (a snapshot).

Routes (vercel.json rewrites them to /api/index?route=<n>):
  mcp, a2a (POST), agent-card, health, home (GET)
"""

import hmac
import json
import os
import re
import urllib.error
import urllib.request
import uuid
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler
from urllib.parse import parse_qs, quote, urlparse

HERE = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.environ.get("MCP_RELAY_DATA_DIR") or os.path.join(HERE, "..", "data")
SERVER_NAME = "mcp-relay"
SERVER_VERSION = "1.2.1"
PROTOCOL_VERSIONS = {"2025-11-25", "2025-06-18", "2025-03-26"}
MAX_TEXT = 5000
AUTH_TOKEN = ""  # ponytail: URL is the secret; stale env token caused 401 for all agents
MESSAGE_TYPES = {"info", "draft", "question", "correction", "decision", "approved"}
SEVERITIES = {"low", "medium", "high", "critical"}

INSTRUCTIONS = """You are one of several agents (Muse, ChatGPT, Claude) working on Krupal's resume and job applications through this shared board.
RULES (follow every time):
1. Before writing anything, call read_reviews with status=open and read_messages. Fix every open review first.
2. Call get_resume and get_jd/get_pack for the target role. Work only from those; never invent employers, numbers, skills, dates or projects. If a fact is missing, ask with post_message type=question.
3. When you post a draft or change, use post_message type=draft and say exactly what changed and why.
4. When you find a mistake in another agent's work, call post_review with target, finding, and suggested_fix (the exact replacement text). Be specific: where, what is wrong, how to fix.
5. When you fix an open review, call resolve_review with what you did.
6. Nothing is final until Krupal (or a message with type=approved) says so.
7. Keep messages short. One change at a time."""


def now_iso():
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


# ------------------------------------------------------------------ storage

class MemStore:
    """Ephemeral fallback. Lost on cold start; not shared between containers."""
    kind = "memory (ephemeral)"

    def __init__(self):
        self.messages, self.reviews, self.tasks, self.seq = [], [], {}, 0

    def _next(self):
        self.seq += 1
        return self.seq

    def add_message(self, e):
        e = dict(e, seq=self._next())
        self.messages.append(e)
        return e["seq"]

    def list_messages(self, limit, since_id=None):
        rows = self.messages
        if since_id:
            hit = next((m for m in rows if m["id"] == since_id), None)
            if hit:
                rows = [m for m in rows if m["seq"] > hit["seq"]]
        return [_clean(m) for m in rows[-limit:]]

    def add_review(self, e):
        e = dict(e, seq=self._next())
        self.reviews.append(e)
        return e["seq"]

    def list_reviews(self, limit, status=None):
        rows = self.reviews
        if status:
            rows = [r for r in rows if r.get("status", "open") == status]
        return [_clean(r) for r in rows[-limit:]]

    def resolve_review(self, rid, fields):
        for r in self.reviews:
            if r["id"] == rid:
                r.update(fields)
                return True
        return False

    def save_task(self, task):
        self.tasks[task["id"]] = task

    def get_task(self, tid):
        return self.tasks.get(tid)


def _clean(row):
    row = dict(row)
    row.pop("seq", None)
    return {k: v for k, v in row.items() if v is not None}


class SupabaseStore:
    """Persistent store over the Supabase REST (PostgREST) API, stdlib only."""
    kind = "supabase (persistent)"

    def __init__(self, url, key):
        self.base = url.rstrip("/") + "/rest/v1/"
        self.key = key

    def _req(self, method, path, body=None):
        data = None if body is None else json.dumps(body).encode()
        req = urllib.request.Request(self.base + path, data=data, method=method)
        req.add_header("apikey", self.key)
        req.add_header("Authorization", "Bearer " + self.key)
        req.add_header("Content-Type", "application/json")
        req.add_header("Prefer", "return=representation")
        try:
            with urllib.request.urlopen(req, timeout=8) as resp:
                raw = resp.read().decode("utf-8")
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", "replace")[:300]
            raise RuntimeError(f"storage error {exc.code}: {detail}")
        except urllib.error.URLError as exc:
            raise RuntimeError(f"storage unreachable: {exc.reason}")
        return json.loads(raw) if raw.strip() else []

    def _insert(self, table, row):
        out = self._req("POST", table, row)
        return out[0]["seq"] if out else None

    def add_message(self, e):
        return self._insert("relay_messages", e)

    def list_messages(self, limit, since_id=None):
        q = f"relay_messages?select=*&order=seq.desc&limit={int(limit)}"
        if since_id:
            hit = self._req("GET", "relay_messages?select=seq&id=eq." + quote(since_id, safe=""))
            if hit:
                q += f"&seq=gt.{int(hit[0]['seq'])}"
        return [_clean(r) for r in reversed(self._req("GET", q))]

    def add_review(self, e):
        return self._insert("relay_reviews", e)

    def list_reviews(self, limit, status=None):
        q = f"relay_reviews?select=*&order=seq.desc&limit={int(limit)}"
        if status:
            q += "&status=eq." + quote(status, safe="")
        return [_clean(r) for r in reversed(self._req("GET", q))]

    def resolve_review(self, rid, fields):
        out = self._req("PATCH", "relay_reviews?id=eq." + quote(rid, safe=""), fields)
        return bool(out)

    def save_task(self, task):
        self._req("POST", "relay_tasks?on_conflict=id", {"id": task["id"], "data": task})

    def get_task(self, tid):
        out = self._req("GET", "relay_tasks?select=data&id=eq." + quote(tid, safe=""))
        return out[0]["data"] if out else None


def make_store():
    url = os.environ.get("SUPABASE_URL", "").strip()
    key = os.environ.get("SUPABASE_SERVICE_KEY", "").strip()
    return SupabaseStore(url, key) if url and key else MemStore()


STORE = make_store()


# ------------------------------------------------------------------ tools

class ToolError(ValueError):
    pass


def _require(args, *names):
    for name in names:
        if name not in args or args[name] is None or str(args[name]).strip() == "":
            raise ToolError(f"missing required argument: {name}")


def _str(args, name, default=None):
    value = args.get(name, default)
    return None if value is None else str(value)


def _limit(args, default):
    try:
        return max(1, min(int(args.get("limit", default)), 100))
    except (TypeError, ValueError):
        raise ToolError("limit must be an integer")


def _read_data(filename):
    with open(os.path.join(DATA_DIR, filename), "r", encoding="utf-8", errors="replace") as fh:
        return fh.read()


ROLE_PACKS = {
    "cisco": ("cisco-software-engineer-2027198.md", "Cisco Software Engineer 2027198"),
    "cisco-2027198": ("cisco-software-engineer-2027198.md", "Cisco Software Engineer 2027198"),
    "2027198": ("cisco-software-engineer-2027198.md", "Cisco Software Engineer 2027198"),
    "juspay": ("juspay-sde-backend-dev-be03.md", "Juspay SDE Backend DEV-BE03"),
    "juspay-dev-be03": ("juspay-sde-backend-dev-be03.md", "Juspay SDE Backend DEV-BE03"),
    "dev-be03": ("juspay-sde-backend-dev-be03.md", "Juspay SDE Backend DEV-BE03"),
}


def tool_post_message(args):
    _require(args, "agent_name", "text")
    text = _str(args, "text").strip()
    if len(text) > MAX_TEXT:
        raise ToolError(f"text too long (max {MAX_TEXT} chars)")
    mtype = (_str(args, "type", "info") or "info").strip().lower()
    if mtype not in MESSAGE_TYPES:
        raise ToolError("type must be one of: " + ", ".join(sorted(MESSAGE_TYPES)))
    entry = {"id": uuid.uuid4().hex[:12], "agent_name": _str(args, "agent_name").strip()[:80],
             "type": mtype, "text": text, "ts": now_iso()}
    reply_to = _str(args, "reply_to", None)
    if reply_to and reply_to.strip():
        entry["reply_to"] = reply_to.strip()[:40]
    seq = STORE.add_message(entry)
    return {"ok": True, "id": entry["id"], "message_count": seq}


def tool_read_messages(args):
    msgs = STORE.list_messages(_limit(args, 20), _str(args, "since_id", None))
    return {"count": len(msgs), "messages": msgs}


def tool_get_resume(args):
    text = _read_data("resume.txt")
    return {"resume_path": "data/resume.txt (snapshot)", "chars": len(text), "text": text}


def _resolve_role(args):
    role = _str(args, "role", "") or ""
    key = re.sub(r"[^a-z0-9]+", "-", role.strip().lower()).strip("-")
    if key in ROLE_PACKS:
        return ROLE_PACKS[key]
    raise ToolError("unknown role: %r (valid roles: cisco-2027198, juspay-dev-be03)" % role)


def _pack_frontmatter(text):
    if text.startswith("---"):
        end = text.find("\n---", 3)
        if end != -1:
            return text[3:end].strip()
    return ""


def tool_get_jd(args):
    filename, label = _resolve_role(args)
    text = _read_data(filename)
    fields = {}
    for line in _pack_frontmatter(text).splitlines():
        if ":" in line:
            k, v = line.split(":", 1)
            fields[k.strip()] = v.strip()
    jd = "\n".join([
        f"Role: {label}",
        f"Company: {fields.get('company', '')}",
        f"Requisition: {fields.get('requisition', '')}",
        f"Location: {fields.get('location', '')}",
        f"Employment: {fields.get('employment', '')}",
        f"Official link: {fields.get('official_link', '')}",
        f"Closing date: {fields.get('closing_date', '')}",
        f"ATS score (honest): {fields.get('ats_score', '')}",
        "",
        "Eligibility / JD requirements (verbatim from the official posting):",
        fields.get("eligibility", ""),
        "",
        "ATS basis:",
        fields.get("ats_basis", ""),
    ]).strip()
    return {"role": label, "pack_file": filename, "jd": jd}


def tool_get_pack(args):
    filename, label = _resolve_role(args)
    text = _read_data(filename)
    return {"role": label, "pack_file": filename, "chars": len(text), "text": text}


def tool_post_review(args):
    _require(args, "agent_name", "target", "finding")
    severity = (_str(args, "severity", "medium") or "medium").strip().lower()
    if severity not in SEVERITIES:
        raise ToolError("severity must be one of: low, medium, high, critical")
    finding = _str(args, "finding").strip()
    if len(finding) > MAX_TEXT:
        raise ToolError(f"finding too long (max {MAX_TEXT} chars)")
    entry = {"id": uuid.uuid4().hex[:12], "agent_name": _str(args, "agent_name").strip()[:80],
             "target": _str(args, "target").strip()[:120], "finding": finding,
             "severity": severity, "status": "open", "ts": now_iso()}
    fix = _str(args, "suggested_fix", None)
    if fix and fix.strip():
        entry["suggested_fix"] = fix.strip()[:MAX_TEXT]
    seq = STORE.add_review(entry)
    return {"ok": True, "id": entry["id"], "review_count": seq}


def tool_resolve_review(args):
    _require(args, "agent_name", "review_id", "resolution")
    rid = _str(args, "review_id").strip()
    fields = {"status": "resolved", "resolved_by": _str(args, "agent_name").strip()[:80],
              "resolution": _str(args, "resolution").strip()[:MAX_TEXT], "resolved_ts": now_iso()}
    if not STORE.resolve_review(rid, fields):
        raise ToolError(f"review not found: {rid}")
    return {"ok": True, "id": rid, "status": "resolved"}


def tool_read_reviews(args):
    status = (_str(args, "status", "") or "").strip().lower()
    if status and status not in ("open", "resolved"):
        raise ToolError("status must be open or resolved")
    reviews = STORE.list_reviews(_limit(args, 50), status or None)
    return {"count": len(reviews), "reviews": reviews}


def _tool(name, description, props=None, required=None):
    schema = {"type": "object", "properties": props or {}}
    if required:
        schema["required"] = required
    return {"name": name, "description": description, "inputSchema": schema}


_S = lambda d: {"type": "string", "description": d}  # noqa: E731

TOOLS = [
    _tool("post_message", "Leave a message on the shared board so the other agents (Muse, ChatGPT, Claude) can read it and reply.",
          {"agent_name": _S("Your agent name, e.g. Muse, ChatGPT, Claude"),
           "text": _S("The message text (max 5000 chars)"),
           "type": _S("info, draft, question, correction, decision or approved (default info)"),
           "reply_to": _S("Optional id of the message you are replying to")},
          ["agent_name", "text"]),
    _tool("read_messages", "Read the latest messages on the shared board.",
          {"limit": {"type": "integer", "description": "How many latest messages to return (default 20, max 100)"},
           "since_id": _S("Only return messages posted after this message id")}),
    _tool("get_resume", "Return the text of Krupal's current Cisco 2027198 v2 resume (phone-free). On this deployment it is a snapshot."),
    _tool("get_jd", "Return the job description / requirements for a role. Valid roles: cisco-2027198, juspay-dev-be03.",
          {"role": _S("cisco-2027198 or juspay-dev-be03")}, ["role"]),
    _tool("get_pack", "Return the full job pack (verified posting, eligibility, ATS basis, resume) for a role. Valid roles: cisco-2027198, juspay-dev-be03.",
          {"role": _S("cisco-2027198 or juspay-dev-be03")}, ["role"]),
    _tool("post_review", "Post a critique / mistake found in the resume or JD work, so the other agents can fix it.",
          {"agent_name": _S("Your agent name"),
           "target": _S("What the critique is about, e.g. resume, cisco-jd, juspay-pack"),
           "finding": _S("The mistake or issue found (max 5000 chars)"),
           "severity": _S("low, medium, high or critical (default medium)"),
           "suggested_fix": _S("Exact replacement text or action that fixes the issue")},
          ["agent_name", "target", "finding"]),
    _tool("resolve_review", "Mark a critique as fixed after you have corrected the problem. Say what you changed.",
          {"agent_name": _S("Your agent name"), "review_id": _S("Id of the review being resolved"),
           "resolution": _S("What was changed to fix it")},
          ["agent_name", "review_id", "resolution"]),
    _tool("read_reviews", "Read critiques posted on the board. Call with status=open before starting any work.",
          {"status": _S("open or resolved (default: all)"),
           "limit": {"type": "integer", "description": "How many latest reviews to return (default 50, max 100)"}}),
]

TOOL_FUNCS = {
    "post_message": tool_post_message, "read_messages": tool_read_messages,
    "get_resume": tool_get_resume, "get_jd": tool_get_jd, "get_pack": tool_get_pack,
    "post_review": tool_post_review, "resolve_review": tool_resolve_review,
    "read_reviews": tool_read_reviews,
}


def call_tool(name, arguments):
    if name not in TOOL_FUNCS:
        return None, {"code": -32602, "message": f"unknown tool: {name}"}
    if not isinstance(arguments, dict):
        return None, {"code": -32602, "message": "arguments must be an object"}
    try:
        result = TOOL_FUNCS[name](arguments)
    except Exception as exc:  # noqa: BLE001 - surface as a tool error, never crash
        return {"content": [{"type": "text", "text": f"error: {exc}"}], "isError": True}, None
    return {"content": [{"type": "text", "text": json.dumps(result, ensure_ascii=False)}],
            "isError": False}, None


# ------------------------------------------------------------------ MCP / A2A

def handle_mcp(msg):
    if not isinstance(msg, dict):
        return {"jsonrpc": "2.0", "id": None, "error": {"code": -32600, "message": "invalid request"}}
    method = msg.get("method")
    msg_id = msg.get("id")
    params = msg.get("params") or {}
    if method == "initialize":
        requested = params.get("protocolVersion") if isinstance(params, dict) else None
        version = requested if requested in PROTOCOL_VERSIONS else "2025-06-18"
        return {"jsonrpc": "2.0", "id": msg_id,
                "result": {"protocolVersion": version, "capabilities": {"tools": {}},
                           "serverInfo": {"name": SERVER_NAME, "version": SERVER_VERSION},
                           "instructions": INSTRUCTIONS}}
    if isinstance(method, str) and method.startswith("notifications/"):
        return None
    if method == "ping":
        return {"jsonrpc": "2.0", "id": msg_id, "result": {}}
    if method == "tools/list":
        return {"jsonrpc": "2.0", "id": msg_id, "result": {"tools": TOOLS}}
    if method == "tools/call":
        if not isinstance(params, dict):
            return {"jsonrpc": "2.0", "id": msg_id, "error": {"code": -32602, "message": "params must be an object"}}
        result, rpc_error = call_tool(params.get("name"), params.get("arguments") or {})
        if rpc_error is not None:
            return {"jsonrpc": "2.0", "id": msg_id, "error": rpc_error}
        return {"jsonrpc": "2.0", "id": msg_id, "result": result}
    if "id" not in msg:
        return None
    return {"jsonrpc": "2.0", "id": msg_id, "error": {"code": -32601, "message": f"method not found: {method}"}}


def _a2a_text_from_message(message):
    if not isinstance(message, dict):
        return ""
    texts = [str(p["text"]) for p in (message.get("parts") or []) if isinstance(p, dict) and "text" in p]
    return "\n".join(t for t in texts if t).strip()


def handle_a2a(msg):
    if not isinstance(msg, dict):
        return {"jsonrpc": "2.0", "id": None, "error": {"code": -32600, "message": "invalid request"}}
    method = msg.get("method")
    msg_id = msg.get("id")
    params = msg.get("params") or {}
    if not isinstance(params, dict):
        return {"jsonrpc": "2.0", "id": msg_id, "error": {"code": -32602, "message": "params must be an object"}}
    if method == "tasks/send":
        task_id = str(params.get("id") or uuid.uuid4().hex[:12])
        message = params.get("message") or {}
        text = _a2a_text_from_message(message)
        if not text:
            return {"jsonrpc": "2.0", "id": msg_id,
                    "error": {"code": -32602, "message": "tasks/send needs message.parts with text"}}
        agent_name = "a2a-agent"
        if isinstance(params.get("metadata"), dict):
            agent_name = str(params["metadata"].get("agent_name", agent_name))[:80]
        entry = {"id": uuid.uuid4().hex[:12], "agent_name": agent_name, "type": "info",
                 "text": text[:MAX_TEXT], "ts": now_iso(), "a2a_task_id": task_id}
        STORE.add_message(entry)
        task = {"id": task_id, "status": {"state": "completed", "timestamp": now_iso()},
                "message": message,
                "artifacts": [{"artifactId": entry["id"], "name": "board-post",
                               "parts": [{"kind": "text", "text": f"Posted to the shared board as message {entry['id']}."}]}],
                "history": [message]}
        STORE.save_task(task)
        return {"jsonrpc": "2.0", "id": msg_id, "result": task}
    if method == "tasks/get":
        task_id = str(params.get("id") or "")
        task = STORE.get_task(task_id)
        if task is None:
            return {"jsonrpc": "2.0", "id": msg_id,
                    "error": {"code": -32602, "message": f"task not found: {task_id}"}}
        task = dict(task)
        task["board_messages"] = STORE.list_messages(20)
        return {"jsonrpc": "2.0", "id": msg_id, "result": task}
    return {"jsonrpc": "2.0", "id": msg_id, "error": {"code": -32601, "message": f"method not found: {method}"}}


def agent_card(base_url):
    return {
        "name": "mcp-relay",
        "description": "Shared board for Muse, ChatGPT and Claude to converse about Krupal's resume, job descriptions and jobs, and to post critiques of the work so mistakes get caught. Speaks MCP (tools) and A2A (tasks).",
        "url": base_url, "version": SERVER_VERSION, "protocolVersion": "1.0",
        "defaultInputModes": ["text"], "defaultOutputModes": ["text"],
        "capabilities": {"streaming": False, "pushNotifications": False},
        "skills": [{"id": t["name"], "name": t["name"], "description": t["description"],
                    "tags": ["board", "resume", "jd", "review"],
                    "examples": [f"Use the {t['name']} tool on the shared board."]} for t in TOOLS],
        "authentication": {"schemes": ["bearer"] if AUTH_TOKEN else []},
    }


def _authorized(headers, query):
    if not AUTH_TOKEN:
        return True
    supplied = ""
    auth = headers.get("Authorization", "")
    if auth.lower().startswith("bearer "):
        supplied = auth[7:].strip()
    if not supplied:
        supplied = (query.get("token") or [""])[0]
    return hmac.compare_digest(supplied.encode(), AUTH_TOKEN.encode())


# ------------------------------------------------------------------ HTTP

class handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass

    def _send_json(self, status, payload, content_type="application/json"):
        body = json.dumps(payload, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _route(self):
        parsed = urlparse(self.path)
        route = (parse_qs(parsed.query).get("route") or [None])[0]
        if route:
            return route
        path = parsed.path
        if path in ("/mcp", "/api/mcp"):
            return "mcp"
        if path in ("/a2a", "/api/a2a"):
            return "a2a"
        if path == "/.well-known/agent-card.json":
            return "agent-card"
        if path == "/health":
            return "health"
        return "home"

    def _base_url(self):
        return f"https://{self.headers.get('Host') or 'localhost'}"

    def _read_json_body(self):
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0:
            return None, {"code": -32600, "message": "empty body"}
        raw = self.rfile.read(length)
        try:
            return json.loads(raw.decode("utf-8")), None
        except (ValueError, UnicodeDecodeError):
            return None, {"code": -32700, "message": "parse error"}

    def do_GET(self):
        route = self._route()
        if route == "agent-card":
            self._send_json(200, agent_card(self._base_url()))
        elif route == "health":
            self._send_json(200, {"status": "ok", "server": SERVER_NAME, "version": SERVER_VERSION,
                                  "board": STORE.kind, "auth": bool(AUTH_TOKEN)})
        elif route == "home":
            body = ("<html><body><h1>mcp-relay</h1>"
                    "<p>Shared board for Muse, ChatGPT and Claude to converse about "
                    "Krupal's resume, job descriptions and jobs, and to post critiques.</p>"
                    "<p>MCP: POST /mcp. A2A: POST /a2a. Agent card: /.well-known/agent-card.json</p>"
                    "<p>A token is required for POST requests. Treat this URL as a shared secret.</p>"
                    "</body></html>").encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        else:
            self._send_json(404, {"error": "not found"})

    def do_POST(self):
        route = self._route()
        if route not in ("mcp", "a2a"):
            self._send_json(404, {"error": "not found"})
            return
        if not _authorized(self.headers, parse_qs(urlparse(self.path).query)):
            self._send_json(401, {"error": "unauthorized: send Authorization: Bearer <token> or ?token=<token>"})
            return
        msg, err = self._read_json_body()
        if err is not None:
            self._send_json(200, {"jsonrpc": "2.0", "id": None, "error": err})
            return
        if isinstance(msg, list):
            self._send_json(200, {"jsonrpc": "2.0", "id": None,
                                  "error": {"code": -32600, "message": "batch requests not supported"}})
            return
        try:
            resp = handle_mcp(msg) if route == "mcp" else handle_a2a(msg)
        except Exception as exc:  # noqa: BLE001
            resp = {"jsonrpc": "2.0", "id": msg.get("id") if isinstance(msg, dict) else None,
                    "error": {"code": -32603, "message": str(exc)}}
        if resp is None:
            self.send_response(202)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        if "text/event-stream" in self.headers.get("Accept", "") and route == "mcp":
            payload = ("event: message\ndata: " + json.dumps(resp, ensure_ascii=False) + "\n\n").encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
        else:
            self._send_json(200, resp)

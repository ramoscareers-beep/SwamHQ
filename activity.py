"""Translate public Codex records into small, source-attributed events."""
import hashlib
import math
import ntpath
import re

from cloud_capture import ITEMS, PHASES, STATES, TURNS
from observe import IDENT, stamp

# Never pass through arbitrary payloads (stdout, arguments, model text, etc.).
RISK = re.compile(
    r"(?i)(?:password|passphrase|access.?key|api.?key|authorization|bearer\s|"
    r"secret|credentials?|cookie|session.?id|token\b|signed.?url|(?:^|[\\/.])env\b|"
    r"auth\.json|\.pem\b|\.pfx\b|\.key\b|id_(?:rsa|ecdsa|ed25519)|private.key|"
    r"://|@|\bsk-|gh[pousr]_|github_pat_|\bxox[baprs]-|\b(?:AKIA|ASIA)[0-9A-Z]{16}|"
    r"\b(?:pwd|passwd|passcode|auth|pin|otp|mfa|totp|pass)\b|(?:^|\s)-p(?:\s|=)|"
    r"encrypted_content|reasoning_content|raw_content|chain.of.thought|"
    r"[a-z0-9+/=_-]{35,}|\b\d{9,}\b|(?:^|\s)[A-Z0-9_]{2,}=)"
)
ID_NAME = re.compile(r"[\w .:/\\+-]{1,190}")
FILE = re.compile(r"""(?i)(?:^|[\s'"(])((?:[a-z]:[\\/])?[\w./\\-]{1,185}\.(?:py|mjs|js|ts|tsx|jsx|html|css|rs|go|cs|gd|cpp|c|h|hpp|shader|txt|md|json|ps1|toml|yml|yaml|xml|lua|sql|sln|csproj|log))(?=$|[\s'"),])""")
TOOL = re.compile(r"(?i)^\s*(?:&\s*)?(git|rg|cat|ls|dir|type|get-content|get-childitem|select-string|python(?:3|\.exe)?|py|node|npm|npx|pnpm|yarn|cargo|rustc|cmake|dotnet|pip|go|pytest|deno|bun|make|tsc|docker|powershell|pwsh|ffmpeg|curl|where-object)\b")
TEST = re.compile(r"(?im)(?:^|[;&|\n])\s*(?:(?:python[3]?|py)\s+-m\s+(?:pytest|unittest)|pytest|(?:npm|yarn|pnpm|bun|cargo|dotnet|go)\s+(?:run\s+)?test|npx\s+(?:vitest|jest|playwright test)|ctest)\b")
BUILD = re.compile(r"(?im)(?:^|[;&|\n])\s*(?:(?:npm|yarn|pnpm|bun|cargo|dotnet|go)\s+(?:run\s+)?build|cmake|make|docker build|tsc|npx tsc)\b")
READ = re.compile(r"(?im)(?:^|[;&|\n])\s*(?:cat|type|more|head|tail|Get-Content|gc|rg|select-string|ls|dir|Get-ChildItem|git\s+(?:log|diff|show|status))\b")
NO_MATCH = re.compile(r"(?i)^\s*(?:rg|grep|git\s+grep)\b")
NOT_RUN = re.compile(r"(?i)(?:^|\s)(?:--(?:help|version|collect-only|dry-run|list-tests)|-h)(?:\s|$)")
PS_ACTION = re.compile(
    r"(?im)(?:^|[;|=(])\s*(?:&\s*)?"
    r"(Get-Content|Get-ChildItem|Get-Item|Select-String|Set-Location|Push-Location|Pop-Location|"
    r"Set-Content|Add-Content|Test-Path|Get-Process|Get-FileHash|git|rg|cd|python|py|node|dotnet|npm|cargo)\b"
    r"[ \t]+(?:(?:-LiteralPath|-Path)\s+)?(?:'([^'\r\n]+)'|\"([^\"\r\n]+)\"|([^;|\s()]+))?"
)
PS_READ = {"get-content":"File check", "get-item":"File lookup", "select-string":"Text search",
           "get-childitem":"Directory listing", "test-path":"Path check", "get-filehash":"File integrity check"}
FEED_KINDS = {f"{item}_{phase}" for item in ITEMS.values() for phase in PHASES}
FEED_STATES = {"thread_started": "unknown", "agent_spawned": "unknown", "stream_ended": "unknown",
               **dict(TURNS.values())}


def label(text, fallback=""):
    return text if isinstance(text, str) and ID_NAME.fullmatch(text) and not RISK.search(text) else fallback


def excerpt(text, limit=160):
    """Opt-in public text only. Drop suspect records outright."""
    if not isinstance(text, str) or len(text) > 32768 or RISK.search(text) or any(c in text for c in ("\x00", "\x60\x60\x60", "data:", "-----BEGIN")):
        return ""
    return "".join(c for c in text[:limit] if c in "\n\t" or c.isprintable()).strip()


def short_id(value):
    return hashlib.sha256(value.encode()).hexdigest()[:18]


def agent(info):
    uid = info["id"]
    parent = info.get("parent")
    parent = parent if isinstance(parent, str) and IDENT.fullmatch(parent) and parent != uid else None
    session = info.get("session")
    session = session if isinstance(session, str) and IDENT.fullmatch(session) else uid
    path = label(info.get("path"))
    role = label(info.get("role")) or (path.split("/")[-1].replace("_", " ") if parent and path else "")
    cwd = info.get("cwd") or ""
    if RISK.search(cwd) or len(cwd) > 320 or any(ord(c) < 32 for c in cwd):
        cwd = ""
    cloud = info["source"] == "cloud"
    return dict(id=uid, parent=parent, session=session, path=path, cwd=cwd, born=info["born"],
                name=label(info.get("name")) or ("Agent " + uid[-4:] if parent else "Lead"),
                role=role or ("Subagent" if parent else "Orchestrator"),
                project=short_id(("cloud/" + session) if cloud else ("local/" + ntpath.normcase(cwd or session))),
                projectName=("Cloud " + session[-6:]) if cloud else (ntpath.basename(cwd.rstrip("/\\")) or "Local workspace"),
                source=info["source"])


def event(a, offset, ts, kind, caption, room=None, state=None, **extra):
    if not math.isfinite(ts) or ts < a["born"] - 0.5:
        return None
    base = dict(id=short_id(f"{a['source']}/{a['id']}/{offset}"), ts=ts, agent=a["id"],
                session=a["session"], parent=a["parent"], project=a["project"], kind=kind,
                room=room, caption=caption, state=state, source=a["source"], confidence="recorded")
    base.update(extra)
    return {k: v for k, v in base.items() if v is not None and v != "" and v != []}


def item_text(item):
    return " ".join(part.get("text", "") for part in item.get("content", [])
                    if isinstance(part, dict) and part.get("type") in ("text", "input_text"))


def file_list(a, names):
    files = []
    for name in names:
        if not label(name) or name.startswith(("\\\\", "//")) or ".." in name.replace("\\", "/").split("/") or ":" in ntpath.splitdrive(name)[1]:
            continue
        full = ntpath.normpath(ntpath.join(a["cwd"], name)) if a["cwd"] else name
        if full not in files:
            files.append(full)
        if len(files) >= 16:
            break
    return files


def script_info(cmd, origin):
    """Describe literal PowerShell references, never infer a successful edit or test."""
    if len(cmd) > 12000 or "@'" in cmd or '@"' in cmd:
        return None
    first = None
    files = []
    for action in PS_ACTION.finditer(cmd):
        name = action[1]
        tool = name.lower()
        if tool in ("set-location", "cd", "push-location", "pop-location"):
            location = label(action[2] or action[3] or action[4])
            origin = {"cwd":location} if ntpath.isabs(location) else None
            continue
        if not first:
            first = name
        if tool in PS_READ or tool in ("set-content", "add-content"):
            value = label(action[2] or action[3] or action[4])
            if not value or (not origin and not ntpath.isabs(value)):
                continue
            if FILE.fullmatch(value):
                files.append((origin or {"cwd":""}, value))
        if len(files)>=16:
            break
    if first:
        paths = list(dict.fromkeys(path for root, value in files for path in file_list(root, [value])))
        return first, paths


def command_info(a, item, details):
    cmd = item.get("command", "")
    if isinstance(cmd, list):
        cmd = cmd[-1] if len(cmd) >= 3 and str(cmd[-2]).lower() in ("-c", "-lc", "-command", "/c") else " ".join(cmd)
    cmd = cmd if isinstance(cmd, str) else ""
    exitcode = item.get("exit_code")
    if type(exitcode) is not int:
        exitcode = None
    failed = item.get("status") in ("failed", "declined") or (isinstance(exitcode, int) and exitcode != 0)
    success = not failed and (exitcode == 0 or item.get("status") == "completed")
    out = item.get("aggregated_output") or ""
    tool = TOOL.search(cmd)
    name = tool[1] if tool else "Terminal"
    safe = name
    if tool:
        for word in cmd[tool.end():].split()[:4]:
            if word.lower() not in ("run", "test", "build", "-m", "unittest", "pytest", "status", "log", "diff", "show", "discover", "playwright", "jest", "vitest", "--version"):
                break
            safe += " " + word
    cwd = label(item.get("cwd"))
    origin = {"cwd": cwd} if cwd and ntpath.isabs(cwd) else a
    files = file_list(origin, [v["path"] for v in item.get("parsed_cmd", []) if isinstance(v, dict) and v.get("type") == "read" and v.get("path")])
    inferred = False
    simple = len(cmd)<4096 and not re.search(r"[;&|\n\r]", cmd.strip())
    safe_preview = simple and not RISK.search(cmd) and not RISK.search(str(item.get("cwd") or ""))
    if not files and safe_preview and len(cmd) < 900:
        files = file_list(origin, FILE.findall(cmd))
        inferred = bool(files)
    script = script_info(cmd, origin) if not simple else None
    if script:
        name, refs = script
        safe = name + " …"
        if not files:
            files = refs
        inferred = True
    kind, room = "command", "dev"
    caption = f"Ran {safe}" if tool else "Ran a terminal command"
    # A pipeline's exit code doesn't establish whether any one step succeeded.
    direct = simple and not NOT_RUN.search(cmd)
    if direct and TEST.match(cmd):
        kind = "test_fail" if failed else "test_pass" if success else "test"
        room = "qa"
        caption = "Test command failed" if failed else "Test command passed" if success else "Test command"
    elif direct and BUILD.match(cmd):
        kind, room = ("error" if failed else "build"), "server"
        caption = "Build command failed" if failed else "Build command finished"
    elif direct and exitcode == 1 and NO_MATCH.match(cmd):
        kind, room, caption = "read", "archive", "Search returned no matches"
    elif failed:
        kind, room = "error", "debug"
        caption = f"{name} exited with {exitcode}" if isinstance(exitcode, int) else "Command failed"
        if script:
            caption = f"Script returned {exitcode}" if exitcode is not None else "Script failed"
    elif script:
        if name.lower() in PS_READ:
            kind, room = "read", "archive"
            caption = PS_READ[name.lower()]
        else:
            caption = "Script with " + name
        if files:
            caption += " · " + ntpath.basename(files[0])
    elif direct and READ.match(cmd):
        kind, room = "read", "archive"
        caption = ("Checked " + ntpath.basename(files[0])) if files else ("Searched the workspace" if name.lower() == "rg" else "Inspected the workspace")
    elif files:
        caption += " · " + ntpath.basename(files[0])
    if kind == "read" and files:
        ext = ntpath.splitext(files[0])[-1].lower()
        if ext in (".md", ".txt"):
            room = "research"
        elif ext in (".css", ".tsx", ".html", ".jsx", ".shader"):
            room = "design"
        elif ext in (".py", ".js", ".ts", ".gd", ".cs", ".cpp", ".rs", ".go", ".lua"):
            room = "dev"
    if not a["parent"] and kind == "command":
        room = "lead"
    output = None
    if isinstance(out, str):
        summaries = re.findall(r"(?im)^(?:Ran \d+ tests? in [\d.]+s|OK|FAILED \(failures=\d+(?:, errors=\d+)?\)|\d+ (?:passed|failed|skipped)(?:, \d+ (?:passed|failed|skipped))* in [\d.]+s|(?:AssertionError|TypeError|SyntaxError|ModuleNotFoundError|ValueError|FileNotFoundError):)", out[:8000])
        output = "\n".join(summaries[:6])
        if details and safe_preview and len(out) < 8192:
            output = excerpt(out, 1600) or output
    duration = item.get("duration")
    duration = duration.get("secs", 0) + duration.get("nanos", 0)/1e9 if isinstance(duration, dict) else None
    return dict(kind=kind, room=room, caption=caption, tool=name, files=files,
                command=(excerpt(cmd, 300) if details and safe_preview else "") or safe,
                result=f"Exit {exitcode}" if isinstance(exitcode, int) else label(item.get("status")),
                duration=duration, output=output, confidence="command reference" if inferred else "recorded")


def local_event(a, offset, row, details=False):
    typ = row["type"]
    p = row["payload"]
    if typ not in ("event_msg", "turn_context", "token_usage_record", "response_item") or not isinstance(p, dict):
        return
    if p.get("thread_id") and p["thread_id"] != a["id"]:
        return
    ts = stamp(row["timestamp"])

    def make(*args, **kw):
        return event(a, offset, ts, *args, **kw)

    if typ == "turn_context":
        return make("model", "", model=label(p.get("model")))
    if typ == "token_usage_record":
        tokens = (p.get("thread_token_usage") or {}).get("total_tokens")
        if isinstance(tokens, int):
            return make("usage", "", tokens=tokens, model=label(p.get("model")), scope="thread")
        return
    t = p.get("type")
    if typ == "response_item":
        # Codex writes received inter-agent mail to the recipient's own thread.
        # Trust only a structured, addressed envelope. Keep the body out of SQLite.
        if t == "agent_message" and p.get("recipient") == (a["path"] or "/root"):
            content = p.get("content") or []
            if not content or not isinstance(content[0], dict):
                return
            header = content[0].get("text", "")
            match = re.match(r"^Message Type: (NEW_TASK|FOLLOWUP_TASK|MESSAGE|FINAL_ANSWER)\r?\n", header)
            if not match:
                return
            assignment = match[1] in ("NEW_TASK", "FOLLOWUP_TASK")
            name = label(p.get("author"))
            payload = ""
            if details:
                payload = item_text(p).partition("Payload:\n")[2].strip()
            return make("task" if assignment else "message",
                        ("Assignment received" if assignment else "Received a result" if match[1] == "FINAL_ANSWER" else "Received a message")
                        + (" from " + name if name else ""),
                        senderPath=name, detail=excerpt(payload, 800))
        # Tool invocation names only, never reasoning, inputs, prompts or function outputs.
        if t == "function_call" and p.get("name") in ("wait_agent", "wait_for_agent", "wait_for_agents"):
            return make("wait", "Waiting for an agent", "break", "waiting", tool=p["name"])
        if t == "function_call" and p.get("name") in ("request_user_input", "request_user_input_async"):
            return make("approval", "Asked for user input", "lead", "approval", tool=p["name"])
        if t == "custom_tool_call" and p.get("name") == "apply_patch":
            return make("tool", "Applying a patch", "dev", tool="apply_patch")
        return
    if t == "token_count":
        info = p.get("info") or {}
        usage = info.get("last_token_usage") or {}
        n = usage.get("input_tokens")
        total = (info.get("total_token_usage") or {}).get("total_tokens")
        window = info.get("model_context_window")
        if isinstance(total, int):
            return make("usage", "", tokens=total, scope="reported", context=n if isinstance(n, int) else None,
                        window=window if isinstance(window, int) else None)
        return
    if t in ("task_started", "turn_started"):
        return make("turn_started", "Started a turn", "dev" if a["parent"] else "lead", "running")
    if t in ("task_complete", "turn_complete", "turn_completed"):
        duration = p.get("duration_ms")
        return make("turn_completed", "Turn completed", state="completed",
                    duration=duration/1000 if isinstance(duration, (int, float)) else None,
                    detail=excerpt(p.get("last_agent_message"), 650) if details else "")
    if t in ("turn_aborted", "task_aborted"):
        return make("interrupted", "Turn interrupted", state="interrupted")
    if t == "turn_failed":
        return make("turn_failed", "Turn failed", "debug", "failed")
    if t in ("exec_approval_request", "apply_patch_approval_request", "request_permissions"):
        return make("approval", "Approval requested", "lead", "approval")
    if t in ("error", "stream_error"):
        return make("error", "Codex reported an error", "debug")
    if t == "collab_waiting_begin":
        ids = p.get("receiver_thread_ids") or []
        return make("wait", "Waiting on a subagent", "break", "waiting",
                    target=ids[0] if ids and IDENT.fullmatch(ids[0]) else None)
    if t == "collab_waiting_end":
        return make("communication", "Wait ended", "conference", "running")
    if t in ("exec_command_begin", "exec_command_end"):
        if t.endswith("begin"):
            return make("command", "Running a command", "dev", tool="Terminal")
        return make(**command_info(a, p, details))
    if t not in ("item_completed", "item_started"):
        return
    i = p["item"]
    k = i.get("type")
    if k in ("Reasoning", "ContextCompaction"):
        return
    if t == "item_started":
        if k == "CommandExecution":
            return make("command", "Running a command", "dev", tool="Terminal")
        return
    if k == "UserMessage":
        return make("task", "Received instructions", state="running",
                    detail=excerpt(item_text(i), 550) if details else None)
    if k == "AgentMessage":
        message = excerpt(item_text(i), 600) if details else ""
        return make("message", message[:90] or ("Submitted a response" if i.get("phase") == "final_answer" else "Posted a progress update"), detail=message)
    if k == "CommandExecution":
        return make(**command_info(a, i, details))
    if k == "FileChange":
        changes = i.get("changes") or {}
        files = file_list(a, changes.keys() if isinstance(changes, dict) else [v.get("path") for v in changes])
        failed = i.get("status") in ("failed", "declined", "rejected")
        confirmed = i.get("status") in ("completed", "success", "succeeded")
        design = any(re.search(r"\.(css|html|tsx|jsx|svg|shader)$", name, re.I) for name in files)
        diff = ""
        if details and isinstance(changes, dict) and all(label(path) for path in changes):
            for change in changes.values():
                value = change.get("unified_diff") or change.get("diff")
                if value:
                    diff = excerpt(value, 2400)
                    break
        what = (ntpath.basename(files[0]) if len(files) == 1 else f"{len(files)} files" if files else "files")
        return make("error" if failed else "edit" if confirmed else "tool",
                    "Patch failed" if failed else ("Updated " if confirmed else "Proposed changes to ") + what,
                    "debug" if failed else "design" if design else "dev",
                    tool="apply_patch", files=files, diff=diff, result=label(i.get("status")))
    if k == "SubAgentActivity":
        action = i.get("kind")
        target = i.get("agent_thread_id")
        captions = {"started":"Delegated work", "interacted":"Agent interaction", "interrupted":"Agent interruption recorded",
                    "completed":"Agent returned a result", "waited":"Checked an agent", "resumed":"Resumed collaboration"}
        return make("spawn" if action == "started" else "communication", captions.get(action, "Subagent activity"),
                    "conference", target=target if isinstance(target, str) and IDENT.fullmatch(target) else None)
    if k in ("WebSearch", "WebSearchCall") or (k == "Extension" and "search" in str(i.get("kind")).lower()):
        return make("search", "Searched the web", "research", tool="web_search")
    if k in ("McpToolCall", "DynamicToolCall", "ToolCall", "Extension"):
        tool = label(i.get("tool") or i.get("kind"), "Tool")[:54]
        failed = i.get("status") == "failed"
        return make("error" if failed else "tool", ("Failed · " if failed else "Used ") + tool,
                    "debug" if failed else "research" if "search" in tool else None, tool=tool)
    if k in ("Plan", "PlanUpdate"):
        return make("progress", "Updated the plan", "lead")


def cloud_event(root, offset, row):
    uid, parent, k = row["id"], row.get("parent"), row["kind"]
    if not IDENT.fullmatch(uid) or (parent is not None and not IDENT.fullmatch(parent)):
        return
    if (uid == root) != (parent is None) or uid == parent:
        return
    if k in ("agent_spawned", "agent_status") and uid == root or k == "thread_started" and uid != root:
        return
    state = row.get("state")
    if k in FEED_STATES:
        if state != FEED_STATES[k]:
            return
    elif k == "agent_status":
        if state not in STATES.values():
            return
    elif k not in FEED_KINDS or state is not None:
        return
    ts = float(row["ts"])
    if not math.isfinite(ts) or ts < 0 or ts >= 253402300800:
        return
    a = agent(dict(id=uid, session=root, parent=parent, born=ts, source="cloud"))
    kind, room = {
        "thread_started": ("created", "lead"), "agent_spawned": ("created", "lobby"),
        "turn_started": ("turn_started", "lead"), "turn_completed": ("turn_completed", None),
        "turn_failed": ("turn_failed", "debug"), "stream_error": ("error", "debug"),
        "agent_status": ("progress", None), "stream_ended": ("progress", None)
    }.get(k, ("tool", None))
    for key, value in {"file_change":("edit" if k=="file_change_completed" else "tool","dev"), "search":("search","research"),
            "command":("command","dev"), "collaboration":("communication","conference"),
            "message":("message",None), "subagent":("communication","conference")}.items():
        if k.startswith(key + "_"):
            kind, room = value
    if k.endswith("_failed"):
        kind, room = ("turn_failed" if k=="turn_failed" else "error"), "debug"
    caption = k.replace("_"," ").capitalize()
    if k == "agent_status":
        caption = "Agent " + (state or "unknown")
    if k == "stream_ended":
        caption = "Feed ended · outcome unknown"
    return a, event(a, offset, ts, kind, caption, room, state, confidence="CLI capture")

"""Opt-in Google Antigravity native hooks and agy --output-format stream-json."""
import json
import ntpath
import os
import re
import time

from activity import event, short_id
from cloud_capture import MAX_LINE, thread_id


# Only these actions cross the collector boundary. Never store model text, raw
# paths, arbitrary tool names, arguments, commands, errors or tool output.
ACTIONS = {
    "start": ("created", "Conversation opened", "lead", "unknown"),
    "spawn": ("created", "Subagent reported", "lobby", "unknown"),
    "input": ("turn_started", "Turn started", None, "running"),
    "invoke": ("task", "Model requested", None, "running"),
    "response": ("message", "Model responded", None, "running"),
    "command": ("command", "Command ran", "dev", "running"),
    "read": ("read", "Read a file", "archive", "running"),
    "edit": ("edit", "Wrote a file", "dev", "running"),
    "search": ("search", "Searched the web", "research", "running"),
    "coordinate": ("communication", "Coordinated agents", "conference", "running"),
    "tool": ("tool", "Tool finished", "dev", "running"),
    "tool_error": ("error", "Tool reported an error", "debug", "running"),
    "success": ("turn_completed", "Turn completed", None, "completed"),
    "failure": ("turn_failed", "Turn failed", "debug", "failed"),
    "interrupted": ("interrupted", "Turn interrupted", None, "interrupted"),
    "wait": ("wait", "Waiting for input", None, "waiting"),
    "stopped": ("stream_ended", "Observation ended without an outcome", None, "unknown"),
}
TOOLS = {
    "run_command": "command", "read_file": "read", "view_file": "read",
    "write_file": "edit", "edit_file": "edit", "write_to_file": "edit",
    "replace_file_content": "edit", "search_web": "search",
    "invoke_subagent": "coordinate", "manage_subagents": "coordinate",
    "send_message": "coordinate",
}
HOOK_STOPS = {
    "NO_TOOL_CALL": "success", "ERROR": "failure", "USER_CANCELED": "interrupted",
    "MAX_TOKEN_BUDGET_EXCEEDED": "interrupted", "MAX_INVOCATIONS": "interrupted",
    "MAX_FORCED_INVOCATIONS": "interrupted",
}
CLI_RESULTS = {
    "SUCCESS": "success", "ERROR": "failure", "INVALID": "failure", "WAITING": "wait",
    "CANCELED": "interrupted", "INTERRUPTED": "interrupted",
}


def _workspace(cwd, root):
    if not isinstance(cwd, str) or not cwd or len(cwd) > 4096:
        cwd = root
    elif ntpath.splitdrive(cwd)[0]:
        cwd = ntpath.normcase(ntpath.normpath(cwd))
    return short_id("antigravity/" + cwd.rstrip("/\\"))


def _append(directory, uid, root, workspace, action):
    directory.mkdir(parents=True, exist_ok=True, mode=0o700)
    path = directory / (uid + ".jsonl")
    if path.is_symlink() or (path.exists() and not path.is_file()):
        raise ValueError("Invalid Antigravity feed")
    record = dict(ts=time.time(), id=uid, root=root, workspace=workspace, action=action)
    data = (json.dumps(record, separators=(",", ":")) + "\n").encode("ascii")
    flags = os.O_CREAT | os.O_WRONLY | os.O_APPEND | getattr(os, "O_NOFOLLOW", 0)
    # A single append per hook, even for tools that finish concurrently.
    fd = os.open(path, flags | getattr(os, "O_BINARY", 0), 0o600)
    try:
        if os.write(fd, data) != len(data):
            raise OSError("Incomplete Antigravity record")
    finally:
        os.close(fd)


def _tool(name, error):
    if error:
        return "tool_error"
    return TOOLS.get(name, "tool") if isinstance(name, str) else "tool"


def _hook(row, directory):
    uid = thread_id(row.get("conversationId"))
    root = thread_id(row.get("rootConversationId", uid))
    if not uid or not root:
        return
    name = row["hookEventName"]
    if name == "SessionStart":
        action = "spawn" if uid != root else "start"
    elif name == "PreInvocation":
        action = "invoke"
    elif name == "PostToolUse" and isinstance(row.get("toolCall"), dict):
        action = _tool(row["toolCall"].get("name"), row.get("error"))
    elif name == "Stop":
        reason = row.get("terminationReason")
        action = HOOK_STOPS.get(reason, "stopped") if isinstance(reason, str) else "stopped"
    else:
        return
    _append(directory, uid, root, _workspace(row.get("cwd"), root), action)


def _records(source):
    while line := source.readline(MAX_LINE + 1):
        if len(line) > MAX_LINE:
            while line and not line.endswith(b"\n"):
                line = source.readline(MAX_LINE)
            continue
        try:
            # Native hooks pass one JSON object, possibly pretty-printed.
            if line.strip() == b"{":
                line += source.read(MAX_LINE + 1 - len(line))
                if len(line) > MAX_LINE:
                    return
            row = json.loads(line.decode("utf-8-sig"))
        except (ValueError, RecursionError):
            continue
        if isinstance(row, dict):
            yield row


def capture(source, directory):
    """Accept one native hook object or one CLI stream. Emit no policy decision."""
    records = _records(source)
    first = next(records, {})
    if "hookEventName" in first:
        return _hook(first, directory)
    root = thread_id(first.get("conversation_id"))
    if first.get("event") != "init" or not root or not isinstance(first.get("init"), dict):
        return
    workspace = _workspace(first["init"].get("cwd"), root)
    known = {root}
    _append(directory, root, root, workspace, "start")
    pending = {root}
    for row in records:
        name = row.get("event")
        if name == "init":
            break
        if name not in ("step_update", "result") or not isinstance(row.get(name), dict):
            continue
        data = row[name]
        uid = thread_id(data.get("conversation_id"))
        if uid not in known:
            continue
        if name == "result":
            status = data.get("status")
            action = CLI_RESULTS.get(status, "stopped") if isinstance(status, str) else "stopped"
            _append(directory, uid, root, workspace, action)
            pending.discard(uid)
            continue
        pending.add(uid)
        info = data.get("subagent_info")
        if isinstance(info, dict) and isinstance(info.get("subagents"), list):
            for item in info["subagents"]:
                child = thread_id(item.get("conversation_id")) if isinstance(item, dict) else None
                if child and child not in known:
                    known.add(child)
                    _append(directory, child, root, workspace, "spawn")
        # Ignore partial text deltas and avoid counting ACTIVE and DONE twice.
        if data.get("state") != "DONE":
            continue
        step = data.get("step_type")
        if step == "tool":
            tool = data.get("tool_info")
            tool = tool if isinstance(tool, dict) else {}
            action = _tool(data.get("tool_name") or tool.get("name"), tool.get("error"))
        elif step in ("user_input", "agent_response"):
            action = "input" if step == "user_input" else "response"
        else:
            continue
        _append(directory, uid, root, workspace, action)
    for uid in sorted(pending):
        _append(directory, uid, root, workspace, "stopped")


def parse(path, offset, row):
    """Revalidate feeds. IDs are namespaced even when UUIDs match other providers."""
    if not isinstance(row, dict):
        return None
    uid = thread_id(row.get("id"))
    root = thread_id(row.get("root"))
    key, action, ts = row.get("workspace"), row.get("action"), row.get("ts")
    if (not uid or not root or uid != path.stem or
            not isinstance(key, str) or not re.fullmatch("[0-9a-f]{18}", key) or
            not isinstance(action, str) or action not in ACTIONS or
            type(ts) not in (int, float) or not 0 < ts < 253402300800):
        return None
    session = "antigravity:" + root
    parent = session if root != uid else None
    agent = dict(id="antigravity:" + uid, session=session, parent=parent, path="", cwd="",
                 born=ts, source="antigravity", project=key, projectName="Antigravity " + key[:6],
                 role="Subagent" if parent else "Orchestrator",
                 name=("Agent " if parent else "Antigravity ") + uid[-4:])
    return agent, event(agent, offset, ts, *ACTIONS[action])

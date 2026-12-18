"""Read Claude Code project transcripts without launching or resuming Claude."""
import ntpath
import re

from activity import event, label, short_id
from observe import IDENT, records, stamp


# Tool names can contain user-defined MCP server names. Only publish fixed labels.
TOOLS = {
    "Bash": ("command", "Requested a shell command", "server"),
    "Read": ("read", "Requested a file read", "archive"),
    "Grep": ("search", "Requested a text search", "research"),
    "Glob": ("search", "Requested a file search", "research"),
    "WebSearch": ("search", "Requested a web search", "research"),
    "WebFetch": ("search", "Requested a web page", "research"),
    "Write": ("tool", "Requested a file write", "dev"),
    "Edit": ("tool", "Requested a file edit", "dev"),
    "NotebookEdit": ("tool", "Requested a notebook edit", "dev"),
    "Agent": ("tool", "Requested a subagent", "conference"),
    "Task": ("tool", "Requested a subagent", "conference"),
    "SendMessage": ("communication", "Requested a message", "conference"),
}


def discover(folder):
    root = folder.resolve()
    for pattern in ("*/*.jsonl", "*/*/subagents/agent-*.jsonl"):
        for path in folder.glob(pattern):
            if path.is_file() and not path.is_symlink() and path.resolve().is_relative_to(root):
                yield path


def _belongs(row, session, child):
    # Exclude copied history from forks and inline sidechain records on a lead.
    return (row.get("sessionId") == session and row.get("agentId") in (None, child)
            and (bool(child) or not row.get("isSidechain")))


def _time(row):
    try:
        return stamp(row["timestamp"])
    except (AttributeError, KeyError, TypeError, ValueError, OSError, OverflowError):
        return None


def _valid_id(value):
    return IDENT.fullmatch(value) or re.fullmatch(r"[a-zA-Z0-9_-]{1,32}", label(value))


def identify(path, file):
    nested = path.parent.name == "subagents" and path.stem.startswith("agent-")
    child = path.stem.removeprefix("agent-") if nested else None
    project = path.parents[2] if nested else path.parent
    session = path.parents[1].name if nested else path.stem
    if not _valid_id(session) or (nested and not _valid_id(child)):
        raise ValueError("Invalid Claude transcript path")
    root = "claude:" + session
    uid = f"{root}:{child}" if child else root
    end = file.seek(0, 2)
    file.seek(0)
    for _, row in records(file, end, codex=False):
        if row.get("type") not in ("user", "assistant") or not _belongs(row, session, child):
            continue
        born = _time(row)
        if born is None or not isinstance(row.get("message"), dict):
            continue
        cwd = row.get("cwd")
        # Check path components with Windows separators so a long POSIX path
        # does not resemble a single base64 credential to the label filter.
        if (not isinstance(cwd, str) or not label(cwd.replace("/", "\\"))
                or not re.match(r"^(?:[a-zA-Z]:[\\/]|/)(?![\\/])", cwd)
                or ".." in cwd.replace("\\", "/").split("/") or ":" in ntpath.splitdrive(cwd)[1]):
            cwd = ""
        # The same project folder also contains children using isolated worktrees.
        return dict(id=uid, session=root, parent=root if child else None, source="claude",
                    name="Agent " + child[-4:] if child else "Claude " + session[-4:],
                    role="Subagent" if child else "Claude Code", path="", born=born, cwd=cwd,
                    project=short_id("claude/" + project.name),
                    projectName=ntpath.basename(cwd.rstrip("/\\")) or "Claude Code")
    raise ValueError("No complete Claude message yet")


def parse(a, offset, row):
    _, session, *child = a["id"].split(":")
    if not _belongs(row, session, child[0] if child else None):
        return None
    ts = _time(row)
    msg = row.get("message")
    if ts is None or not isinstance(msg, dict) or row.get("isMeta") or row.get("isCompactSummary"):
        return None
    content = msg.get("content")
    blocks = [b for b in content if isinstance(b, dict)] if isinstance(content, list) else []
    has_text = bool(content) if isinstance(content, str) else any(b.get("type") == "text" for b in blocks)

    def emit(kind, caption, room=None, state=None):
        return event(a, offset, ts, kind, caption, room, state)

    if row.get("type") == "user":
        results = [b for b in blocks if b.get("type") == "tool_result"]
        if results:
            if any(b.get("is_error") is True for b in results):
                return emit("error", "A tool reported an error", "debug")
            return emit("progress", "Received a tool result")
        if has_text:
            return emit("turn_started", "Received instructions", state="running")
    elif row.get("type") == "assistant":
        if row.get("isApiErrorMessage"):
            return emit("error", "Claude reported an API error", "debug")
        tools = [b.get("name") for b in blocks if b.get("type") == "tool_use"]
        if len(tools) > 1:
            return emit("tool", f"Requested {len(tools)} tools", state="running")
        if tools:
            tool = tools[0] if isinstance(tools[0], str) else ""
            return emit(*TOOLS.get(tool, ("tool", "Requested a tool", None)), state="running")
        if msg.get("stop_reason") == "end_turn":
            return emit("turn_completed", "Claude finished responding", state="completed")
        if msg.get("stop_reason") in ("max_tokens", "refusal", "model_context_window_exceeded"):
            return emit("interrupted", "Response stopped early", state="interrupted")
        if has_text:
            return emit("message", "Claude sent a message")
    return None

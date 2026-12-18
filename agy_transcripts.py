"""Best-effort read-only support for Antigravity App's local transcripts."""
from activity import event, short_id
from observe import IDENT, records, stamp


PROJECT = short_id("antigravity/transcripts")
TOOLS = {
    "run_command": ("command", "Requested a command", "server"),
    "read_file": ("read", "Requested a file read", "archive"),
    "view_file": ("read", "Requested a file view", "archive"),
    "edit_file": ("tool", "Requested a file edit", "dev"),
    "write_file": ("tool", "Requested a file write", "dev"),
    "search_web": ("search", "Requested a web search", "research"),
    "swarm": ("communication", "Requested agent coordination", "conference"),
    "swarm_wait": ("communication", "Requested a wait for agents", "conference"),
    "post_message": ("communication", "Requested a message", "conference"),
    "read_board": ("read", "Requested the team board", "conference"),
    "update_steps": ("tool", "Requested a plan update", "lead"),
    "manage_task": ("tool", "Requested a task update", "lead"),
}


def discover(folder):
    root = folder.resolve()
    for path in folder.glob("*/.system_generated/logs/transcript.jsonl"):
        if (IDENT.fullmatch(path.parents[2].name) and path.is_file()
                and not path.is_symlink() and path.resolve().is_relative_to(root)):
            yield path


def identity(path):
    return "antigravity:" + path.parents[2].name.lower()


def identify(path, file):
    end = file.seek(0, 2)
    file.seek(0)
    for _, row in records(file, end, codex=False):
        if row.get("source") not in ("MODEL", "USER_EXPLICIT", "SYSTEM"):
            continue
        try:
            born = stamp(row.get("created_at"))
        except (ValueError, TypeError, AttributeError, OverflowError, OSError):
            continue
        uid = identity(path)
        # The native transcript does not prove a working directory or parent.
        return dict(id=uid, session=uid, parent=None, source="antigravity",
                    project=PROJECT, projectName="Local conversations", cwd="", path="",
                    role="Agent", born=born, name="Session " + uid[-6:])
    raise ValueError("No complete Antigravity step yet")


def parse(a, offset, row):
    # No prompt text, tool arguments, reasoning or tool output enters the journal.
    source = row.get("source")
    if source not in ("USER_EXPLICIT", "MODEL"):
        return None
    ts = stamp(row["created_at"])
    def emit(*args):
        return event(a, f"native/{offset}", ts, *args)
    if source == "USER_EXPLICIT":
        if row.get("type") == "USER_INPUT":
            return emit("turn_started", "Received instructions", None, "running")
        return None
    if row.get("status") == "ERROR":
        return emit("error", "Step reported an error", "debug", "unknown")
    if row.get("status") == "CANCELED":
        return emit("interrupted", "Step canceled", None, "interrupted")
    if row.get("status") not in ("RUNNING", "DONE"):
        return None
    calls = row.get("tool_calls")
    if isinstance(calls, list) and calls:
        if len(calls) > 1:
            return emit("tool", f"Requested {len(calls)} tools", None, "running")
        name = calls[0].get("name") if isinstance(calls[0], dict) else None
        return emit(*TOOLS.get(name, ("tool", "Requested a tool", None)), "running")
    if row.get("type") == "PLANNER_RESPONSE":
        return emit("message", "Model responded", None, "unknown")
    if row.get("type") == "GENERIC":
        if row["status"] == "RUNNING":
            return emit("progress", "Step started", None, "running")
        # DONE refers to one step, never the outcome of the whole turn.
        return emit("progress", "Step finished")
    return None

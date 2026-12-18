"""Read Codex Cloud JSONL or Antigravity events and retain only activity metadata."""

import argparse
import json
from pathlib import Path
import re
import sys
import time


UUID = re.compile(r"[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}")
MAX_LINE = 8 * 1024 * 1024
TURNS = {
    "turn.started": ("turn_started", "running"),
    "turn.completed": ("turn_completed", "completed"),
    "turn.failed": ("turn_failed", "failed"),
    "error": ("stream_error", "unknown"),
}
ITEMS = {
    "command_execution": "command",
    "file_change": "file_change",
    "mcp_tool_call": "tool",
    "tool_call": "tool",
    "web_search": "search",
    "collab_tool_call": "collaboration",
    "sub_agent_activity": "subagent",
    "agent_message": "message",
    "todo_list": "plan",
}
PHASES = ("started", "updated", "completed", "failed", "interrupted")
STATES = {
    "pending_init": "waiting",
    "running": "running",
    "completed": "completed",
    "errored": "failed",
    "interrupted": "interrupted",
    "shutdown": "interrupted",
    "not_found": "unknown",
}


def thread_id(value):
    return value.lower() if isinstance(value, str) and UUID.fullmatch(value) else None


def events(source):
    """Skip unrecognized input without echoing prompts, tool results or errors."""
    while line := source.readline(MAX_LINE + 1):
        if len(line) > MAX_LINE:
            while line and not line.endswith(b"\n"):
                line = source.readline(MAX_LINE)
            continue
        try:
            event = json.loads(line.decode("utf-8-sig"))
        except (ValueError, RecursionError):
            continue
        if isinstance(event, dict) and isinstance(event.get("type"), str):
            yield event


def capture(source, directory):
    stream = events(source)
    first = next(stream, {})
    root = thread_id(first.get("thread_id"))
    if first.get("type") != "thread.started" or not root:
        raise ValueError("Expected a new Codex thread")

    directory.mkdir(parents=True, exist_ok=True, mode=0o700)
    parents = {root: None}
    # The lifetime of a collector is independent of the remote workers.
    pending = set()
    # Exclusive creation prevents overwriting or following an existing feed.
    with (directory / f"{root}.jsonl").open("x", encoding="ascii", buffering=1) as output:
        def emit(agent, kind, state=None):
            if agent != root and state:
                if state in ("running", "waiting"):
                    pending.add(agent)
                else:
                    pending.discard(agent)
            record = {"ts": time.time(), "id": agent, "parent": parents[agent],
                      "kind": kind, "state": state}
            output.write(json.dumps(record, separators=(",", ":")) + "\n")

        def end_children():
            for child in sorted(pending):
                emit(child, "stream_ended", "unknown")

        emit(root, "thread_started", "unknown")
        while True:
            try:
                event = next(stream)
            except StopIteration:
                break
            except (OSError, KeyboardInterrupt):
                end_children()
                emit(root, "stream_ended", "unknown")
                raise
            name = event["type"]
            if name == "thread.started":
                break  # Never mix independent threads.
            if name in TURNS:
                # An error may be followed by recovery or by a definitive turn.failed.
                terminal = name in ("turn.completed", "turn.failed")
                if terminal:
                    end_children()
                emit(root, *TURNS[name])
                if terminal:
                    return
                continue
            if name not in ("item.started", "item.updated", "item.completed"):
                continue
            item = event.get("item")
            if not isinstance(item, dict) or not isinstance(item.get("type"), str):
                continue
            kind = ITEMS.get(item["type"])
            if not kind:
                continue
            phase = name.split(".")[1]
            if phase == "completed" and item.get("status") in ("failed", "interrupted"):
                phase = item["status"]
            sender = thread_id(item.get("sender_thread_id", root))
            if sender not in parents:
                continue
            emit(sender, f"{kind}_{phase}")
            if kind != "collaboration":
                continue

            # A successful spawn finishes the tool call, not the child's turn.
            states = item.get("agents_states", {})
            receivers = item.get("receiver_thread_ids", [])
            if not isinstance(states, dict) or not isinstance(receivers, list):
                continue
            if item.get("tool") == "spawn_agent" and phase == "completed":
                for target in receivers:
                    child = thread_id(target)
                    if child and child not in parents:
                        parents[child] = sender
                        emit(child, "agent_spawned", "unknown")
            for target, info in states.items():
                child = thread_id(target)
                if child == root or child not in parents or not isinstance(info, dict):
                    continue
                status = info.get("status")
                if isinstance(status, str) and status in STATES:
                    emit(child, "agent_status", STATES[status])
        # The upstream CLI can disconnect while the remote job continues.
        end_children()
        emit(root, "stream_ended", "unknown")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dir", type=Path, help="Override the default capture directory")
    parser.add_argument("--antigravity", action="store_true", help="Read a Google Antigravity hook or stream-json")
    args = parser.parse_args()
    try:
        if args.antigravity:
            import antigravity_source
            antigravity_source.capture(sys.stdin.buffer, args.dir or Path.home() / ".swamhq" / "antigravity")
        else:
            capture(sys.stdin.buffer, args.dir or Path.home() / ".swamhq" / "feeds")
        return 0
    except (OSError, ValueError):
        if args.antigravity:
            return 0  # A monitoring failure must never block a tool invocation.
        print("Capture failed. Check the new thread stream and feed directory.", file=sys.stderr)
        return 1
    finally:
        # A broken pipe could disrupt the producer even if capture failed.
        try:
            while sys.stdin.buffer.read(65536):
                pass
        except OSError:
            pass


if __name__ == "__main__":
    sys.exit(main())

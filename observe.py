"""Read-only local Codex discovery and bounded, non-resuming smoke test."""
from datetime import datetime
from pathlib import Path
import argparse
import json
import os
import re
import time

HOME = Path(os.getenv("CODEX_HOME") or Path.home() / ".codex")
FEEDS = Path.home() / ".swamhq" / "feeds"
IDENT = re.compile(r"[a-fA-F0-9]{8}-(?:[a-fA-F0-9]{4}-){3}[a-fA-F0-9]{12}")
MAX_LINE = 2**21


def stamp(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp()


def discovery(folder):
    for path in folder.rglob("rollout-*.jsonl"):
        if path.is_file() and not path.is_symlink() and path.resolve().is_relative_to(folder.resolve()):
            yield path


def metadata(file):
    file.seek(0)
    record = json.loads(file.readline(MAX_LINE))
    if record["type"] != "session_meta":
        raise ValueError("Missing metadata")
    info = record["payload"]
    source = info.get("source")
    spawn = source.get("subagent", {}).get("thread_spawn", {}) if isinstance(source, dict) and isinstance(source.get("subagent"), dict) else {}
    uid = info["id"]
    if not IDENT.fullmatch(uid):
        raise ValueError("Invalid thread ID")
    parent = info.get("parent_thread_id") or spawn.get("parent_thread_id")
    return dict(id=uid, session=info.get("session_id") or parent or uid, parent=parent,
                ordinal=info.get("subagent_history_start_ordinal") or 0,
                cwd=info.get("cwd", ""), born=stamp(info.get("timestamp") or record["timestamp"]),
                name=info.get("agent_nickname") or spawn.get("agent_nickname"),
                role=info.get("agent_role") or spawn.get("agent_role"),
                path=info.get("agent_path") or spawn.get("agent_path"), source="local")


def own_start(file, info):
    """Find the first line owned by this child. Inherited events can have NEW timestamps."""
    remaining = int(info.get("ordinal") or 0)
    file.seek(0)
    while remaining > 0:
        block = file.read(512*1024)
        if not block:
            raise ValueError("Incomplete inherited prefix")
        lines = block.count(b"\n")
        if lines >= remaining:
            i = -1
            for _ in range(remaining):
                i = block.index(b"\n", i+1)
            file.seek(file.tell()-len(block)+i+1)
            break
        remaining -= lines
    return file.tell()


def records(file, stop, codex=True):
    """Yield complete lines up to a snapshot boundary, leaving partial lines for later."""
    while file.tell() < stop:
        start = file.tell()
        raw = file.readline(min(MAX_LINE, stop-start))
        if not raw:
            return
        if not raw.endswith(b"\n"):
            while file.tell() < stop:
                raw = file.readline(min(MAX_LINE, stop-file.tell()))
                if not raw:
                    file.seek(start)
                    return
                if raw.endswith(b"\n"):
                    break
            if not raw.endswith(b"\n"):
                file.seek(start)
                return
            continue
        if codex and not any(tag in raw[:160] for tag in (b"event_msg", b"turn_context", b"token_usage_record", b"response_item", b'"ts"')):
            continue
        try:
            data = json.loads(raw)
            if isinstance(data, dict):
                yield start, data
        except (ValueError, RecursionError):
            continue


def tail(file, size, count):
    file.seek(max(0, size-count))
    if file.tell():
        file.readline(count)


def probe(folder, seconds):
    # Keep terminal output on the same allowlisted event path as the viewer.
    from activity import agent, local_event

    positions = {}
    end = time.monotonic() + seconds
    while True:
        for path in discovery(folder):
            try:
                size = path.stat().st_size
                if positions.get(path) == size:
                    continue
                with path.open("rb") as file:
                    info = metadata(file)
                    person = agent(info)
                    if path in positions and positions[path] <= size:
                        file.seek(positions[path])
                    else:
                        first = own_start(file, info)
                        tail(file, size, 256*1024)
                        file.seek(max(first, file.tell()))
                    last, count = None, 0
                    for offset, row in records(file, size):
                        e = local_event(person, offset, row)
                        if e and e["kind"] not in ("model", "usage"):
                            last = (row["timestamp"], e["kind"])
                            count += 1
                    if last:
                        print("delta" if path in positions else "found", person["projectName"],
                              person["id"][:8], person["name"], (person["parent"] or "-")[:8],
                              count, *last, flush=True)
                    positions[path] = file.tell()
            except (OSError, ValueError, KeyError, TypeError, AttributeError, IndexError, OverflowError):
                continue
        if time.monotonic() >= end:
            return
        time.sleep(1)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seconds", type=float, default=0)
    probe(HOME / "sessions", parser.parse_args().seconds)

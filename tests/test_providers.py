"""Cross-provider integration tests using isolated local files."""
import io
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from antigravity_source import capture
from monitor import Monitor


ROOT = "11111111-0000-4000-8000-000000000001"
CHILD = "11111111-0000-4000-8000-000000000002"
TS = "2026-10-01T12:01:00Z"
HIDDEN = "private-synthetic-content"


def append(path, **row):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("ab") as f:
        f.write(json.dumps(row).encode("utf8") + b"\n")


class ProviderTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.home = Path(temp.name)
        self.native = self.home / "brain" / CHILD / ".system_generated/logs/transcript.jsonl"
        self.capture = self.home / "hooks"
        self.claude = self.home / "claude"
        self.codex = self.home / "codex"
        self.db = self.home / "memory.sqlite"
        self.m = self.open()

    def open(self, **flags):
        monitor = Monitor(self.codex, self.home / "feeds", self.db, claude=self.claude,
                          brain=self.home / "brain", antigravity=self.capture, **flags)
        self.addCleanup(monitor.writer.close)
        return monitor

    def scan(self):
        self.m.scan()
        data = self.m.snapshot()
        self.assertNotIn(HIDDEN.encode(), data)
        return json.loads(data)

    def put_native(self):
        append(self.native, source="USER_EXPLICIT", type="USER_INPUT", created_at=TS, content=HIDDEN)
        append(self.native, source="MODEL", type="PLANNER_RESPONSE", status="DONE", created_at=TS,
               thinking=HIDDEN, tool_calls=[{"name": "edit_file", "args": {"Path": HIDDEN}}])
        append(self.native, source="MODEL", type="GENERIC", status="DONE", created_at=TS, content=HIDDEN)

    def test_concurrent_sources_and_subagents_even_with_overlapping_ids(self):
        self.put_native()
        append(self.codex / "rollout-demo.jsonl", type="session_meta", timestamp=TS,
               payload={"id": CHILD, "cwd": "/projects/Example"})
        common = dict(sessionId=CHILD, timestamp=TS, cwd="/projects/Example",
                      type="user", message={"content": HIDDEN})
        append(self.claude / "example" / (CHILD + ".jsonl"), **common)
        child = self.claude / "example" / CHILD / "subagents/agent-cafe.jsonl"
        append(child, agentId="cafe", isSidechain=True, **common)
        originals = {p: p.read_bytes() for p in self.home.rglob("*.jsonl")}
        first = self.scan()
        self.assertEqual(first["health"]["claude"], 2)
        self.assertEqual(first["health"]["antigravity"], 1)
        self.assertEqual(first["health"]["local"], 1)
        people = {a["id"]: a for a in first["agents"]}
        self.assertEqual(set(people), set(first["health"]["connected"]))
        self.assertEqual(len(people), 4)
        self.assertEqual(people["claude:" + CHILD + ":cafe"]["parent"], "claude:" + CHILD)
        self.assertEqual(len({a["project"] for a in people.values()}), 3)
        self.assertEqual(self.scan()["events"], first["events"])
        for path, contents in originals.items():
            self.assertEqual(contents, path.read_bytes())
        append(child, sessionId=CHILD, timestamp=TS, type="assistant", agentId="cafe",
               message={"content": HIDDEN, "stop_reason": "end_turn"})
        self.m.scan()
        delta = json.loads(self.m.snapshot(first["cursor"]))
        self.assertEqual([e["kind"] for e in delta["events"]], ["turn_completed"])
        self.assertNotIn(HIDDEN, str(delta))
        self.assertEqual(self.m.preview(delta["events"][0]["id"]), {})

    def test_step_done_is_not_turn_completion_and_capture_enriches_identity(self):
        self.put_native()
        first = self.scan()
        self.assertEqual([e["kind"] for e in first["events"]], ["created", "turn_started", "tool", "progress"])
        self.assertIsNone(first["agents"][0]["parent"])
        for uid in (ROOT, CHILD):
            hook = dict(hookEventName="SessionStart", conversationId=uid, rootConversationId=ROOT, cwd="/work")
            capture(io.BytesIO(json.dumps(hook).encode()), self.capture)
        combined = self.scan()
        self.assertEqual(combined["health"]["antigravityFeeds"], 2)
        self.assertEqual(combined["health"]["antigravity"], 0)
        self.assertEqual(len(combined["agents"]), 2)
        people = {a["id"]: a for a in combined["agents"]}
        self.assertEqual(people["antigravity:" + CHILD]["parent"], "antigravity:" + ROOT)
        self.assertEqual(len({e["project"] for e in combined["events"]}), 1)
        self.assertEqual(len(combined["events"]), 6)
        self.m.writer.close()
        self.m = self.open()
        self.assertEqual(self.scan()["events"], combined["events"])

    def test_disabled_codex_and_partial_native_line(self):
        self.m.writer.close()
        self.m = self.open(codex=False)
        append(self.codex / "rollout-a.jsonl", type="session_meta", timestamp=TS, payload={"id": CHILD})
        self.put_native()
        with self.native.open("ab") as f:
            f.write(b'{"source":"MODEL","status":"ERROR",')
        first = self.scan()
        self.assertEqual(first["health"]["local"], 0)
        self.assertEqual(len(first["agents"]), 1)
        with self.native.open("ab") as f:
            f.write(b'"created_at":"2026-10-01T12:04:00Z"}\n')
        second = self.scan()
        self.assertEqual(second["events"][-1]["kind"], "error")
        self.assertEqual(len(second["events"]), len(first["events"]) + 1)

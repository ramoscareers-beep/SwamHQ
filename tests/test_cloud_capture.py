import io
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from cloud_capture import capture


ROOT = "01234567-0123-7012-8012-012345678901"
CHILD = "01234567-0123-7012-8012-012345678902"
START = {"type": "thread.started", "thread_id": ROOT}
SECRET = "private-prompt-or-tool-output"


def lines(*events):
    return b"".join(json.dumps(event).encode() + b"\n" for event in events)


def collab(tool, status):
    return {"type": "item.completed", "item": {
        "type": "collab_tool_call", "tool": tool, "status": "completed",
        "sender_thread_id": ROOT, "receiver_thread_ids": [CHILD],
        "agents_states": {CHILD: {"status": status, "message": SECRET}},
        "prompt": SECRET,
    }}


class CloudCaptureTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(dir=Path(__file__).resolve().parent)
        self.addCleanup(temp.cleanup)
        self.directory = Path(temp.name)
        self.feed = self.directory / f"{ROOT}.jsonl"

    def records(self):
        raw = self.feed.read_text(encoding="ascii")
        self.assertNotIn(SECRET, raw)
        rows = [json.loads(line) for line in raw.splitlines()]
        for row in rows:
            self.assertEqual(set(row), {"ts", "id", "parent", "kind", "state"})
            self.assertIsInstance(row["ts"], float)
        return rows

    def test_cli_sanitizes_and_records_independent_child_states(self):
        stream = lines(
            START, {"type": "turn.started"},
            {"type": "item.started", "item": {"type": "command_execution", "command": SECRET}},
            collab("spawn_agent", "running"), collab("wait", "completed"),
            {"type": "item.completed", "item": {"type": "agent_message", "text": SECRET}},
            {"type": "turn.completed"},
        )
        result = subprocess.run(
            [sys.executable, str(Path(__file__).resolve().parents[1] / "cloud_capture.py"),
             "--dir", str(self.directory)], input=stream, capture_output=True, timeout=10,
        )
        self.assertEqual(result.returncode, 0)
        self.assertEqual(result.stdout + result.stderr, b"")
        rows = self.records()
        child = [row for row in rows if row["id"] == CHILD]
        self.assertTrue(all(row["parent"] == ROOT for row in child))
        self.assertEqual([(row["kind"], row["state"]) for row in child], [
            ("agent_spawned", "unknown"), ("agent_status", "running"),
            ("agent_status", "completed"),
        ])
        self.assertEqual(rows[2]["kind"], "command_started")
        self.assertIsNone(rows[2]["state"])
        self.assertEqual(rows[-1]["state"], "completed")

    def test_invalid_identifiers_and_existing_files(self):
        for value in ["../escape", "CON", SECRET, {}, None]:
            with self.assertRaises(ValueError):
                capture(io.BytesIO(lines({"type": "thread.started", "thread_id": value})),
                        self.directory)
        self.assertEqual(list(self.directory.iterdir()), [])
        self.feed.write_text("existing")
        with self.assertRaises(FileExistsError):
            capture(io.BytesIO(lines(START)), self.directory)
        self.assertEqual(self.feed.read_text(), "existing")

    def test_unknown_activity_cannot_fabricate_agent_or_completion(self):
        data = lines(START, {"type": "turn.started"}) + b"invalid json\n" + lines(
            {"type": "item.started", "item": {"type": [SECRET]}},
            {"type": "item.completed", "item": {"type": SECRET}},
            collab("send_message", "completed"),
            {"type": "item.completed", "item": {"type": "sub_agent_activity", "kind": "completed"}},
        )
        capture(io.BytesIO(data), self.directory)
        rows = self.records()
        self.assertEqual({row["id"] for row in rows}, {ROOT})
        self.assertEqual(rows[-1]["kind"], "stream_ended")
        self.assertEqual(rows[-1]["state"], "unknown")

    def test_flushes_each_record_before_reading_next(self):
        class Stream(io.BytesIO):
            def readline(inner, size):
                if inner.tell():
                    self.assertEqual(self.records()[-1]["kind"], "thread_started")
                return super().readline(size)

        capture(Stream(lines(START, {"type": "turn.failed", "error": {"message": SECRET}})),
                self.directory)
        self.assertEqual(self.records()[-1]["state"], "failed")

    def test_stream_error_is_not_a_terminal_verdict(self):
        stream = lines(START, {"type": "turn.started"}, collab("spawn_agent", "running"),
                       {"type":"error", "message":SECRET}, {"type":"turn.failed"})
        capture(io.BytesIO(stream), self.directory)
        self.assertEqual([(r["id"], r["kind"], r["state"]) for r in self.records()[-3:]], [
            (ROOT, "stream_error", "unknown"),
            (CHILD, "stream_ended", "unknown"),
            (ROOT, "turn_failed", "failed"),
        ])

    def test_broken_stream_does_not_leave_remote_children_running(self):
        class Broken(io.BytesIO):
            def readline(inner, size):
                row = super().readline(size)
                if row:
                    return row
                raise BrokenPipeError()

        with self.assertRaises(BrokenPipeError):
            capture(Broken(lines(START, {"type":"turn.started"}, collab("spawn_agent", "running"))),
                    self.directory)
        self.assertEqual([(r["id"], r["state"]) for r in self.records()[-2:]],
                         [(CHILD, "unknown"), (ROOT, "unknown")])


if __name__ == "__main__":
    unittest.main()

"""Byte-level rollout checks. No test reads the user's session directory."""
from io import BytesIO
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from observe import MAX_LINE, discovery, metadata, own_start, records, stamp, tail


ROOT = "01234567-0123-7012-8012-000000000001"
CHILD = "01234567-0123-7012-8012-000000000002"
WHEN = "2026-10-01T13:00:00.000Z"


def line(kind, **props):
    return json.dumps({"type": kind, "timestamp": WHEN, "payload": props}).encode() + b"\n"


class RolloutTests(unittest.TestCase):
    def test_discovery_and_timestamps(self):
        with TemporaryDirectory() as folder:
            root = Path(folder)
            date = root / "2026" / "10" / "01"
            date.mkdir(parents=True)
            files = ["rollout-sample.jsonl", "rollout-hidden.txt", "metadata.jsonl"]
            for filename in files:
                (date / filename).touch()
            self.assertEqual(list(discovery(root)), [date / files[0]])
        self.assertEqual(stamp(WHEN), stamp("2026-10-01T06:00:00-07:00"))

    def test_session_tree_preserves_actual_parent_over_fork(self):
        spawn = {"parent_thread_id": ROOT, "agent_path": "/root/qa",
                 "agent_role": "reviewer", "agent_nickname": "June"}
        source = {"subagent": {"thread_spawn": spawn}}
        info = metadata(BytesIO(line("session_meta", id=CHILD, source=source)))
        self.assertEqual((info["parent"], info["session"]), (ROOT, ROOT))
        self.assertEqual((info["path"], info["name"], info["role"]), ("/root/qa", "June", "reviewer"))
        fork = metadata(BytesIO(line("session_meta", id=CHILD, source="cli", forked_from_id=ROOT)))
        self.assertIsNone(fork["parent"])
        self.assertEqual(fork["session"], CHILD)
        with self.assertRaises(ValueError):
            metadata(BytesIO(line("session_meta", id="../outside")))
        with self.assertRaises(ValueError):
            metadata(BytesIO(line("event_msg", id=ROOT)))

    def test_own_start_spans_multiple_blocks(self):
        prefix = line("session_meta", id=CHILD, subagent_history_start_ordinal=3)
        prefix += line("compacted", content="x" * 600_000) + line("event_msg", type="task_complete")
        stream = BytesIO(prefix + line("event_msg", type="task_started"))
        self.assertEqual(own_start(stream, metadata(stream)), len(prefix))
        self.assertEqual(json.loads(stream.readline())["payload"]["type"], "task_started")
        with self.assertRaises(ValueError):
            own_start(BytesIO(b"partial"), {"ordinal": 1})

    def test_snapshot_boundary_preserves_partial_records(self):
        first = line("event_msg", type="task_started")
        data = first + line("event_msg", type="task_complete")
        stream = BytesIO(data)
        self.assertEqual([x for x, _ in records(stream, len(data)-2)], [0])
        self.assertEqual(stream.tell(), len(first))
        self.assertEqual([x for x, _ in records(stream, len(data))], [len(first)])
        tail(stream, len(data), len(data)-1)
        self.assertEqual(stream.tell(), len(first))

    def test_bad_and_oversized_lines_do_not_hide_the_next_record(self):
        data = b'{"type":"event_msg", broken}\n'
        data += line("response_item", content="x" * MAX_LINE)
        stream = BytesIO(data + line("turn_context", model="example"))
        # The last read can race with a truncation, leaving fewer bytes than stat reported.
        self.assertEqual([pos for pos, _ in records(stream, len(data)+500)], [len(data)])
        self.assertEqual(stream.read(), b"")


if __name__ == "__main__":
    unittest.main()

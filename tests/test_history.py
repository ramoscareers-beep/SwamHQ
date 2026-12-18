"""Historical pages keep a stable ordering while the collector continues writing."""
from base64 import urlsafe_b64encode
import json
from pathlib import Path
import struct
import tempfile
import unittest

from monitor import Monitor


class HistoryTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        self.monitor = Monitor(root / "local", root / "cloud", root / "viewer.sqlite")
        self.addCleanup(self.monitor.writer.close)

    def insert(self, entries):
        with self.monitor.writer:
            self.monitor.writer.executemany(
                "INSERT INTO events (id,uid,pos,ts,body) VALUES (?,?,?,?,?)",
                ((str(i), "agent", i, ts, json.dumps({"id": i, "ts": ts})) for i, ts in entries))

    def test_stable_keyset_with_tied_timestamps_and_concurrent_backfill(self):
        # Out-of-order timestamps and ties across both the reset and the page boundary.
        entries = [(i, 1790000000.12345 + (i % 100) / 1000) for i in range(70003)]
        self.insert(entries)
        page = json.loads(self.monitor.snapshot())
        self.assertEqual(len(page["events"]), 60000)
        self.assertRegex(page["older"], r"^[\w-]{32}$")
        first = self.monitor.history(page["older"])
        appended = [(71000, 1800000000), (71001, 1600000000), (71002, page["events"][0]["ts"])]
        self.insert(appended)
        self.assertEqual(self.monitor.history(page["older"]), first)
        second = json.loads(first)
        self.assertEqual(len(second["events"]), 10000)
        last = json.loads(self.monitor.history(second["older"]))
        self.assertEqual(len(last["events"]), 3)
        self.assertIsNone(last["older"])
        original = last["events"] + second["events"] + page["events"]
        self.assertEqual([(e["id"], e["ts"]) for e in original],
                         sorted(entries, key=lambda r: (r[1], r[0])))
        delta = json.loads(self.monitor.snapshot(page["cursor"]))
        self.assertFalse(delta["reset"])
        self.assertNotIn("older", delta)
        self.assertEqual([(e["id"], e["ts"]) for e in delta["events"]], appended)

    def test_no_cursor_when_empty_or_at_exact_limit(self):
        self.assertIsNone(json.loads(self.monitor.snapshot())["older"])
        self.insert((i, 100) for i in range(60000))
        snapshot = json.loads(self.monitor.snapshot())
        self.assertIsNone(snapshot["older"])
        self.insert((i, 100) for i in range(60000, 70000))
        at_limit = json.loads(self.monitor.history(json.loads(self.monitor.snapshot())["older"]))
        self.assertEqual(len(at_limit["events"]), 10000)
        self.assertIsNone(at_limit["older"])

    def test_invalid_and_stale_cursors_rejected(self):
        self.insert([(0, 100)])
        def key(ts, seq, latest):
            return urlsafe_b64encode(struct.pack(">dQQ", ts, seq, latest)).decode()
        for cursor in (None, "", 23, "?", [], "a"*33, "@"*32, "A"*32, key(100, 1, 2**63),
                       key(float("nan"), 1, 1), key(100, 2, 1), key(100, 1, 2), key(99, 1, 1)):
            with self.subTest(cursor=cursor), self.assertRaises(ValueError):
                self.monitor.history(cursor)


if __name__ == "__main__":
    unittest.main()

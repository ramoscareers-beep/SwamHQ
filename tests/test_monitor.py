"""Exercise the same journal and incremental reads as the live UI, on fixtures."""
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from monitor import Monitor


LEAD = "01234567-0123-7012-8012-000000000001"
CHILD = "01234567-0123-7012-8012-000000000002"
OTHER = "01234567-0123-7012-8012-000000000003"
PROJECT = r"C:\Work\Sample"


def record(second, category, **payload):
    return json.dumps(dict(timestamp=f"2026-10-01T13:00:{second:02}.000Z", type=category,
                           payload=payload)).encode() + b"\n"


def start(uid=LEAD, cwd=PROJECT, **kw):
    return record(0, "session_meta", id=uid, cwd=cwd, **kw)


def msg(second, kind, **kwargs):
    return record(second, "event_msg", type=kind, **kwargs)


def item(second, item_type, **kwargs):
    return msg(second, "item_completed", item=dict(type=item_type, **kwargs))


def append(path, data):
    with path.open("ab") as stream:
        stream.write(data)


class MonitorTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.home = Path(temp.name)
        self.sessions = self.home / "sessions"
        self.feeds = self.home / "feeds"
        self.sessions.mkdir()
        self.feeds.mkdir()
        self.lead = self.sessions / "rollout-lead.jsonl"
        self.open_journal()

    def open_journal(self):
        self.monitor = Monitor(self.sessions, self.feeds, self.home / "monitor.sqlite")
        self.addCleanup(self.monitor.writer.close)

    def poll(self, after=0):
        self.monitor.scan()
        return json.loads(self.monitor.snapshot(after))

    def test_live_discovery_across_projects_and_correct_child_attribution(self):
        self.lead.write_bytes(start() + msg(1, "task_started"))
        other = self.sessions / "rollout-other.jsonl"
        other.write_bytes(start(OTHER, r"C:\Work\Elsewhere"))
        first = self.poll()
        self.assertEqual(first["health"]["local"], 2)
        self.assertEqual({a["projectName"] for a in first["agents"]}, {"Sample", "Elsewhere"})
        append(self.lead, item(2, "SubAgentActivity", kind="started", agent_thread_id=CHILD))
        child = self.sessions / "rollout-child.jsonl"
        raw = start(CHILD, parent_thread_id=LEAD, session_id=LEAD, agent_nickname="June",
                    subagent_history_start_ordinal=3)
        # Inherited commands can have a fresh timestamp. The child's first personal event
        # is at line index 3. Explicitly foreign thread IDs stay excluded, too.
        raw += msg(2, "task_complete") + item(2, "CommandExecution", command="npm test", exit_code=1)
        raw += msg(3, "task_started") + msg(4, "task_complete", thread_id=LEAD)
        raw += item(5, "FileChange", status="completed", changes={"ui.css": {"type": "add"}})
        child.write_bytes(raw)
        mtime = child.stat().st_mtime_ns
        second = self.poll(first["cursor"])
        self.assertFalse(second["reset"])
        roster = {a["id"]: a for a in second["agents"]}
        self.assertEqual(roster[CHILD]["parent"], LEAD)
        self.assertEqual(roster[CHILD]["project"], roster[LEAD]["project"])
        self.assertEqual(roster[CHILD]["name"], "June")
        self.assertEqual([e["target"] for e in second["events"] if e["kind"] == "spawn"], [CHILD])
        seen = [e for e in second["events"] if e["agent"] == CHILD]
        self.assertEqual([e["kind"] for e in seen], ["created", "turn_started", "edit"])
        self.assertEqual(seen[-1]["room"], "design")
        self.assertEqual(seen[-1]["files"], [PROJECT + r"\ui.css"])
        self.assertEqual(child.read_bytes(), raw)
        self.assertEqual(child.stat().st_mtime_ns, mtime)

    def test_partial_append_restart_and_disconnect_without_false_completion(self):
        last = msg(2, "task_complete", duration_ms=2350)
        self.lead.write_bytes(start() + msg(1, "task_started") + last[:-5])
        first = self.poll()
        self.assertEqual(first["events"][-1]["state"], "running")
        self.assertEqual(self.poll(first["cursor"])["events"], [])
        self.monitor.writer.close()
        append(self.lead, last[-5:])
        self.open_journal()
        next_page = self.poll(first["cursor"])
        self.assertEqual(len(next_page["events"]), 1)
        done = next_page["events"][0]
        self.assertEqual((done["state"], done["duration"]), ("completed", 2.35))
        self.assertEqual(self.poll(next_page["cursor"])["events"], [])
        self.assertEqual(len(self.poll()["events"]), 3)
        self.lead.unlink()
        disconnected = self.poll(next_page["cursor"])
        self.assertEqual(disconnected["health"]["connected"], [])
        self.assertEqual(disconnected["events"], [])
        self.assertEqual(self.monitor.preview(done["id"]), {})

    def test_received_delegation_is_addressed_and_detail_is_opt_in(self):
        def envelope(recipient, text):
            return record(3, "response_item", type="agent_message", author="/root",
                          recipient=recipient, content=[
                              {"type":"input_text","text":"Message Type: NEW_TASK\nTask name: /root/qa\nSender: /root\nPayload:\n"},
                              {"type":"input_text","text":text}])
        self.lead.write_bytes(start(CHILD, parent_thread_id=LEAD, agent_path="/root/qa")
                              + envelope("/root/other","Different recipient")
                              + envelope("/root/qa","Review the UI")
                              + envelope("/root/qa","api_key=private"))
        result = self.poll()
        self.assertNotIn("Review the UI", json.dumps(result))
        tasks = [e for e in result["events"] if e["kind"] == "task"]
        self.assertEqual(len(tasks),2)
        self.assertEqual(self.monitor.preview(tasks[0]["id"])["detail"], "Review the UI")
        self.assertNotIn("detail", self.monitor.preview(tasks[1]["id"]))

    def test_history_backfill_does_not_block_or_duplicate_live_events(self):
        data = start() + msg(1, "task_started")
        data += record(2, "response_item", type="message", content="x" * 1_500_000)
        data += msg(3, "request_permissions")
        self.lead.write_bytes(data)
        first = self.poll()
        self.assertGreater(first["health"]["pending"], 0)
        self.assertEqual(first["events"][-1]["state"], "approval")
        append(self.lead, msg(4, "turn_aborted"))
        delta = self.poll(first["cursor"])
        self.assertEqual([e["state"] for e in delta["events"]], ["interrupted"])
        with self.monitor.writer:
            for _ in range(10):
                if self.monitor.backfill(budget=128) == 0:
                    break
            else:
                self.fail("backfill did not converge")
        result = self.poll()
        self.assertEqual([e["kind"] for e in result["events"]],
                         ["created", "turn_started", "approval", "interrupted"])
        self.assertTrue(self.poll(result["cursor"] + 100)["reset"])

    def test_journal_excludes_reasoning_and_plaintext_previews(self):
        secret = "sk-EXAMPLE0123456789"
        public = "Review the layout"
        raw = start() + item(1, "Reasoning", raw_content="private thought")
        raw += record(1, "response_item", type="reasoning", encrypted_content="private trace")
        raw += item(2, "UserMessage", content=[{"type": "text", "text": public}])
        raw += item(3, "AgentMessage", content=[{"type": "text", "text": "api_key=" + secret}])
        raw += item(4, "CommandExecution", command="python -m unittest", exit_code=1,
                    aggregated_output=f"password={secret}\nRan 3 tests in 0.31s\nFAILED (failures=1)")
        self.lead.write_bytes(raw)
        snapshot = self.poll()
        for fragment in ("private thought", "private trace", secret, public):
            self.assertNotIn(fragment, json.dumps(snapshot))
        by_kind = {e["kind"]: e for e in snapshot["events"]}
        self.assertEqual(set(by_kind), {"created", "task", "message", "test_fail"})
        self.assertEqual(self.monitor.preview(by_kind["task"]["id"])["detail"], public)
        self.assertNotIn("detail", self.monitor.preview(by_kind["message"]["id"]))
        failure = by_kind["test_fail"]
        self.assertEqual(failure["room"], "qa")
        self.assertIn("FAILED (failures=1)", failure["output"])
        self.assertNotIn(secret, json.dumps(self.monitor.preview(failure["id"])))
        self.assertEqual(self.monitor.preview("../rollout-lead.jsonl"), {})
        self.lead.write_bytes(raw.replace(LEAD.encode(), OTHER.encode()))
        self.assertEqual(self.monitor.preview(by_kind["task"]["id"]), {})

    def test_cloud_capture_is_independent_of_local_sources(self):
        self.lead.write_bytes(start())
        feed = self.feeds / f"{OTHER}.jsonl"
        rows = [
            dict(ts=10, id=OTHER, parent=None, kind="thread_started", state="unknown"),
            dict(ts=11, id=OTHER, parent=None, kind="turn_started", state="running"),
            dict(ts=12, id=CHILD, parent=OTHER, kind="agent_spawned", state="unknown"),
            dict(ts=13, id=CHILD, parent=OTHER, kind="agent_status", state="running"),
            dict(ts=14, id=CHILD, parent=OTHER, kind="agent_status", state="completed"),
        ]
        feed.write_text("".join(json.dumps(r) + "\n" for r in rows), encoding="ascii")
        snapshot = self.poll()
        self.assertEqual(snapshot["health"]["cloud"], 1)
        self.assertEqual(snapshot["health"]["local"], 1)
        cloud = {a["id"]: a for a in snapshot["agents"] if a["source"] == "cloud"}
        self.assertEqual(set(cloud), {OTHER, CHILD})
        self.assertEqual(cloud[CHILD]["parent"], OTHER)
        self.assertEqual(cloud[CHILD]["project"], cloud[OTHER]["project"])
        events = [e for e in snapshot["events"] if e["agent"] == CHILD]
        self.assertEqual([e["state"] for e in events], ["unknown", "running", "completed"])
        self.assertEqual(self.monitor.preview(events[0]["id"]), {})

    def test_replacement_with_more_bytes_does_not_inherit_the_old_cursor(self):
        self.lead.write_bytes(start() + msg(1, "task_started"))
        before = self.poll()
        self.monitor.writer.close()
        self.lead.write_bytes(start(OTHER, r"C:\Work\Elsewhere") + msg(2, "task_started") + msg(3, "task_complete"))
        self.open_journal()
        after = self.poll(before["cursor"])
        self.assertEqual([e["kind"] for e in after["events"]], ["created", "turn_started", "turn_completed"])
        self.assertEqual({e["agent"] for e in after["events"]}, {OTHER})
        self.assertEqual(after["health"]["connected"], [OTHER])

    def test_truncated_file_reuses_offsets_without_reusing_old_preview(self):
        self.lead.write_bytes(start() + item(1, "AgentMessage", content=[{"type": "text", "text": "Previous report"}]))
        old = self.poll()
        old_id = old["events"][-1]["id"]
        self.lead.write_bytes(start() + item(2, "AgentMessage", content=[{"type": "text", "text": "New report"}]))
        new = self.poll(old["cursor"])
        self.assertEqual(len(new["events"]), 1)
        new_id = new["events"][0]["id"]
        self.assertNotEqual(old_id, new_id)
        self.assertEqual(self.monitor.preview(old_id), {})
        self.assertEqual(self.monitor.preview(new_id), {"detail": "New report"})
        self.assertEqual(self.poll(new["cursor"])["events"], [])

    def test_multistep_commands_do_not_prove_test_results(self):
        self.lead.write_bytes(start()
            + item(1, "CommandExecution", command="npm test ; echo done", exit_code=0)
            + item(2, "CommandExecution", command="pytest --collect-only", exit_code=0)
            + item(3, "CommandExecution", command="rg foo", exit_code=1)
            + item(4, "CommandExecution", command="pytest", exit_code=0)
            + item(5, "CommandExecution", command="pytest", exit_code=1)
            + item(6, "CommandExecution", command="cat readme.md", cwd=PROJECT + r"\docs", exit_code=0))
        results = self.poll()["events"][1:]
        self.assertEqual([e["kind"] for e in results], ["command","command","read","test_pass","test_fail","read"])
        self.assertEqual(results[-1]["files"], [PROJECT + r"\docs\readme.md"])

    def test_script_paths_are_references_only(self):
        self.lead.write_bytes(start()
            + item(1, "CommandExecution", command=r"Set-Location 'C:\Work\Art'; Get-Content -LiteralPath player.gd | Select-Object -First 2", exit_code=0)
            + item(2, "CommandExecution", command="Set-Content launch.js -Value whatever; Get-Content auth.json", exit_code=0))
        first, second = self.poll()["events"][1:]
        self.assertEqual(first["files"], [r"C:\Work\Art\player.gd"])
        self.assertEqual(first["confidence"], "command reference")
        self.assertEqual(second["kind"], "command")
        self.assertNotIn("auth.json", json.dumps(second))

    def test_preview_refuses_sensitive_commands_outputs_and_json_fields(self):
        shown = "do-not-display"
        self.lead.write_bytes(start()
            + item(1, "CommandExecution", command="cat .env", exit_code=0, aggregated_output=shown)
            + item(2, "AgentMessage", content=[{"type":"text", "text":json.dumps({"access_token":shown})}])
            + item(3, "FileChange", status="completed", changes={"auth.json":{"unified_diff":shown}})
            + item(4, "CommandExecution", command="echo ready", exit_code=0, aggregated_output='{"raw_content":"' + shown + '"}'))
        snapshot = self.poll()
        previews = [self.monitor.preview(e["id"]) for e in snapshot["events"]]
        self.assertNotIn(shown, json.dumps([snapshot, previews]))

    def test_unrecognized_cloud_rows_cannot_inject_captions_or_cross_sessions(self):
        self.lead.write_bytes(start())
        feed = self.feeds / f"{OTHER}.jsonl"
        rows = [
            dict(ts=10, id=OTHER, parent=None, kind="thread_started", state="unknown"),
            dict(ts=11, id=OTHER, parent=None, kind="private_string", state=None),
            dict(ts=12, id=CHILD, parent=None, kind="turn_completed", state="completed"),
            dict(ts=13, id=LEAD, parent=OTHER, kind="agent_status", state="running"),
            dict(ts=14, id=OTHER, parent=None, kind="command_started", state="completed"),
            dict(ts=15, id=OTHER, parent=None, kind="file_change_started", state=None),
        ]
        feed.write_text("".join(json.dumps(r) + "\n" for r in rows), encoding="ascii")
        snapshot = self.poll()
        self.assertEqual({a["id"] for a in snapshot["agents"]}, {LEAD, OTHER})
        cloud = [e for e in snapshot["events"] if e["source"] == "cloud"]
        self.assertEqual([(e["kind"], e["agent"]) for e in cloud], [("created", OTHER), ("tool", OTHER)])


if __name__ == "__main__":
    unittest.main()

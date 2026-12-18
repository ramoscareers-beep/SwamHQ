"""Synthetic Google Antigravity native hook and headless CLI fixtures."""
import io
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from antigravity_source import capture, parse


ROOT = "11111111-2222-3333-4444-555555555555"
CHILD = "22222222-3333-4444-5555-666666666666"
OTHER = "33333333-4444-5555-6666-777777777777"
SENSITIVE = "never-include-this"
INIT = {"event": "init", "conversation_id": ROOT, "init": {"cwd": "/private/" + SENSITIVE}}


def step(kind, uid=ROOT, state="DONE", **fields):
    return dict(event="step_update", step_update=dict(
        conversation_id=uid, state=state, step_type=kind, **fields))


class AntigravityTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)

    def feed(self, *data):
        stream = b"".join(json.dumps(row).encode() + b"\n" for row in data)
        capture(io.BytesIO(stream), self.folder)

    def read(self, uid=ROOT):
        path = self.folder / (uid + ".jsonl")
        raw = path.read_bytes()
        self.assertNotIn(SENSITIVE.encode(), raw)
        self.assertNotIn(b"private", raw)
        return [parse(path, offset, json.loads(line))
                for offset, line in enumerate(raw.splitlines())]

    def test_native_hooks_and_child_link(self):
        common = dict(conversationId=ROOT, cwd="C:\\private\\" + SENSITIVE,
                      lastUserInput=SENSITIVE, modelName=SENSITIVE)
        self.feed(dict(common, hookEventName="SessionStart"))
        self.feed(dict(common, hookEventName="PreInvocation"))
        child = dict(common, conversationId=CHILD, rootConversationId=ROOT,
                     cwd=common["cwd"].lower().replace("\\", "/") + "/")
        self.feed(dict(child, hookEventName="SessionStart"))
        self.feed(dict(child, hookEventName="PostToolUse", result=SENSITIVE,
                       toolCall={"name": "read_file", "args": {"Path": SENSITIVE}}))
        self.feed(dict(child, hookEventName="PostToolUse", error=SENSITIVE,
                       toolCall={"name": SENSITIVE}))
        self.feed(dict(child, hookEventName="Stop", terminationReason="USER_CANCELED"))
        self.feed(dict(common, hookEventName="Stop", terminationReason="NO_TOOL_CALL"))
        root, sub = self.read(), self.read(CHILD)
        agent = sub[0][0]
        self.assertEqual(root[0][0]["id"], "antigravity:" + ROOT)
        self.assertEqual(agent["id"], "antigravity:" + CHILD)
        self.assertEqual(agent["parent"], root[0][0]["id"])
        self.assertEqual(agent["session"], agent["parent"])
        self.assertEqual(agent["project"], root[0][0]["project"])
        self.assertEqual([e["state"] for _, e in root], ["unknown", "running", "completed"])
        self.assertEqual([e["kind"] for _, e in sub], ["created", "read", "error", "interrupted"])
        self.assertTrue(all(e["source"] == "antigravity" for _, e in sub))

    def test_cli_stream(self):
        agents = {"subagents": [{"conversation_id": CHILD, "role": SENSITIVE, "log_uri": SENSITIVE}]}
        self.feed(INIT, step("user_input", text_delta=SENSITIVE),
                  step("agent_response", state="ACTIVE", text_delta=SENSITIVE),
                  step("agent_response", text_delta=SENSITIVE),
                  step("tool", state="ACTIVE", subagent_info=agents),
                  step("tool", subagent_info=agents, tool_name="invoke_subagent"),
                  step("tool", CHILD, tool_name="edit_file", tool_info={"output": SENSITIVE}),
                  step("tool", OTHER, tool_name="run_command"),
                  step("tool", tool_name="run_command", tool_info={"parameters": SENSITIVE}),
                  step("tool", tool_name=SENSITIVE, tool_info={"error": {"message": SENSITIVE}}),
                  dict(event="result", result=dict(conversation_id=ROOT, status="SUCCESS", response=SENSITIVE)))
        self.assertFalse((self.folder / (OTHER + ".jsonl")).exists())
        self.assertEqual([e["kind"] for _, e in self.read()],
                         ["created", "turn_started", "message", "communication", "command",
                          "error", "turn_completed"])
        sub = self.read(CHILD)
        self.assertEqual([e["kind"] for _, e in sub], ["created", "edit", "stream_ended"])
        self.assertEqual(sub[-1][1]["state"], "unknown")

    def test_incomplete_stream_and_unrecognized_outcome(self):
        self.feed(INIT, step("user_input"))
        self.assertEqual(self.read()[-1][1]["state"], "unknown")
        self.feed(dict(hookEventName="Stop", conversationId=ROOT, terminationReason=SENSITIVE))
        self.assertEqual(self.read()[-1][1]["state"], "unknown")

    def test_untrusted_records(self):
        for uid in ("../escape", None, [], 1):
            self.feed(dict(hookEventName="SessionStart", conversationId=uid))
        self.feed(dict(hookEventName="PreToolUse", conversationId=ROOT))
        self.assertEqual(list(self.folder.iterdir()), [])
        self.feed(INIT)
        path = self.folder / (ROOT + ".jsonl")
        row = json.loads(path.read_bytes().splitlines()[0])
        for edit in (dict(ts=True), dict(ts=float("nan")), dict(ts=10**500), dict(id=CHILD),
                     dict(root=""), dict(workspace=SENSITIVE), dict(action=[]), dict(action=SENSITIVE)):
            self.assertIsNone(parse(path, 0, dict(row, **edit)))

    def test_hook_cli_is_silent(self):
        row = dict(hookEventName="Stop", conversationId=ROOT, terminationReason="ERROR", error=SENSITIVE)
        script = Path(__file__).resolve().parents[1] / "cloud_capture.py"
        command = [sys.executable, "-B", str(script), "--antigravity", "--dir", str(self.folder)]
        result = subprocess.run(command, input=json.dumps(row, indent=2).encode(), capture_output=True,
                                check=True, timeout=10)
        self.assertEqual((result.stdout, result.stderr), (b"", b""))
        self.assertEqual(self.read()[0][1]["state"], "failed")


if __name__ == "__main__":
    unittest.main()

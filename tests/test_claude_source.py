"""Synthetic Claude Code transcripts. No local profiles or model calls."""
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from claude_source import discover, identify, parse
from observe import MAX_LINE


SID = "10000000-0000-4000-8000-000000000001"
OTHER = "10000000-0000-4000-8000-000000000002"


def row(role="user", content="hidden", **extra):
    return {"type": role, "message": {"role": role, "content": content},
            "timestamp": "2026-10-01T12:00:01Z", "cwd": "/work/Sample", "sessionId": SID, **extra}


def line(message):
    return json.dumps(message).encode() + b"\n"


def read_agent(path):
    with path.open("rb") as file:
        return identify(path, file)


class ClaudeTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)
        self.project = self.folder / "-work-Sample"
        self.project.mkdir()
        self.lead = self.project / (SID + ".jsonl")
        self.lead.write_bytes(line({"type": "file-history-snapshot"}) + line(row()))
        self.agent = read_agent(self.lead)

    def test_project_and_subagent(self):
        child = self.project / SID / "subagents" / "agent-abc123.jsonl"
        child.parent.mkdir(parents=True)
        message = row(agentId="abc123", isSidechain=True, cwd=r"C:\work\Child")
        child.write_bytes(line(message))
        (child.parent / "other.jsonl").touch()
        self.assertEqual(set(discover(self.folder)), {self.lead, child})
        self.assertEqual(self.agent["projectName"], "Sample")
        self.assertTrue(self.agent["id"].startswith("claude:"))
        a = read_agent(child)
        self.assertEqual(a["session"], self.agent["id"])
        self.assertEqual(a["parent"], self.agent["id"])
        self.assertEqual(a["project"], self.agent["project"])
        self.assertEqual(a["projectName"], "Child")
        self.assertEqual(parse(a, 0, message)["agent"], a["id"])
        self.assertIsNone(parse(self.agent, 0, message))
        self.assertIsNone(parse(a, 0, dict(message, agentId="other")))
        self.assertIsNone(parse(a, 0, dict(message, sessionId=OTHER)))
        self.assertEqual(child.read_bytes(), line(message))

    def test_incomplete_or_foreign_prefix(self):
        prefix = b"bad\n" + b"x" * MAX_LINE + b"\n" + line(row(sessionId=OTHER))
        data = prefix + line(row(cwd="/work/../hidden"))
        self.lead.write_bytes(data[:-1])
        with self.assertRaises(ValueError):
            read_agent(self.lead)
        self.lead.write_bytes(data)
        self.assertEqual(read_agent(self.lead)["cwd"], "")
        self.assertIsNone(parse(self.agent, 0, row(timestamp=None)))
        self.assertIsNone(parse(self.agent, 0, row(isMeta=True)))

    def test_abbreviated_ids_and_safe_paths(self):
        lead = self.project / "abc123.jsonl"
        for path, expected in [("/home/developer/workspaces/experiments/Demo", "Demo"),
                               ("//server/share", "Claude Code"), ("/data/secret", "Claude Code")]:
            lead.write_bytes(line(row(sessionId="abc123", cwd=path)))
            a = read_agent(lead)
            self.assertEqual(a["projectName"], expected)
            self.assertEqual(a["project"], self.agent["project"])
            self.assertEqual(a["cwd"], path if expected == "Demo" else "")

    def test_turn_boundaries(self):
        a = self.agent
        prompt = parse(a, 0, row())
        self.assertEqual(prompt["state"], "running")
        self.assertEqual(prompt["source"], "claude")
        self.assertNotIn("hidden", json.dumps([a, prompt]))
        self.assertIsNone(parse(a, 1, row("assistant", [{"type": "thinking", "thinking": "hidden"}])))
        answer = row("assistant", [{"type": "text", "text": "hidden"}])
        self.assertNotIn("state", parse(a, 2, answer))
        answer["message"]["stop_reason"] = "end_turn"
        final = parse(a, 3, answer)
        self.assertEqual(final["state"], "completed")
        self.assertNotIn("hidden", json.dumps(final))
        answer["message"]["stop_reason"] = "max_tokens"
        self.assertEqual(parse(a, 4, answer)["state"], "interrupted")

    def test_tools_never_store_arguments_results_or_custom_names(self):
        for name, kind in [("Bash", "command"), ("Read", "read"), ("Edit", "tool"),
                           ("Agent", "tool"), ("mcp__hidden", "tool")]:
            call = {"type": "tool_use", "name": name, "input": {"command": "hidden"}}
            e = parse(self.agent, 0, row("assistant", [call]))
            self.assertEqual(e["kind"], kind)
            self.assertNotIn("hidden", json.dumps(e))
        result = {"type": "tool_result", "content": "hidden"}
        e = parse(self.agent, 1, row(content=[result], toolUseResult={"stdout": "hidden"}))
        self.assertEqual(e["kind"], "progress")
        self.assertNotIn("hidden", json.dumps(e))
        result["is_error"] = True
        error = parse(self.agent, 2, row(content=[result]))
        self.assertEqual(error["kind"], "error")
        self.assertNotIn("state", error)

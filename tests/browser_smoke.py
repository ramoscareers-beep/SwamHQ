r"""Exercise the real server and headless Edge against temporary synthetic feeds.

Run with a Python environment containing Playwright and an installed Microsoft Edge:
    .venv\Scripts\python.exe -B tests/browser_smoke.py
"""
from contextlib import contextmanager
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import subprocess
import sys
from tempfile import TemporaryDirectory
import time

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[1]
LEAD, CHILD, OTHER, CLOUD, WORKER, LATE = [
    f"01234567-0000-7000-8000-{n:012d}" for n in range(1, 7)
]
WORKSPACE = r"C:\Synthetic\MockAlpha"
TASK = "Check the synthetic collision boundary."
FAILURE = "Landing did not register in the fixture."


def record(ts, category, **payload):
    return dict(timestamp=datetime.fromtimestamp(ts, timezone.utc).isoformat(),
                type=category, payload=payload)


def msg(ts, kind, **extra):
    return record(ts, "event_msg", type=kind, **extra)


def item(ts, item_type, **extra):
    return msg(ts, "item_completed", item=dict(type=item_type, **extra))


def append(file, *rows):
    with file.open("a", encoding="utf-8") as output:
        output.writelines(json.dumps(row) + "\n" for row in rows)


def fixture(sessions, feeds):
    t = time.time()
    lead = sessions / "rollout-lead.jsonl"
    child = sessions / "rollout-one.jsonl"
    append(lead,
           record(t-160, "session_meta", id=LEAD, cwd=WORKSPACE),
           msg(t-150, "task_started"),
           item(t-120, "SubAgentActivity", kind="started", agent_thread_id=CHILD),
           item(t-65, "FileChange", status="completed", changes={"jump.ts": {}}))
    append(child,
           record(t-120, "session_meta", id=CHILD, session_id=LEAD, parent_thread_id=LEAD,
                  agent_nickname="June", agent_role="Reviewer", cwd=WORKSPACE),
           msg(t-115, "task_started"),
           item(t-111, "UserMessage", content=[{"type": "text", "text": TASK}]),
           item(t-93, "Reasoning", raw_content="DO_NOT_DISPLAY_REASONING"),
           item(t-76, "AgentMessage", content=[{"type": "text", "text": "api_key=DO_NOT_DISPLAY_KEY"}]),
           item(t-61, "FileChange", status="completed",
                changes={"jump.ts": {"unified_diff": "-foo\n+bar"}}),
           item(t-51, "SubAgentActivity", kind="interacted", agent_thread_id=LEAD),
           item(t-9, "CommandExecution", command="npm test jump.ts",
                exit_code=1, aggregated_output=FAILURE))
    append(sessions / "rollout-beta.jsonl",
           record(t-200, "session_meta", id=OTHER, cwd=r"C:\Synthetic\MockBeta"),
           msg(t-180, "task_started"), msg(t-90, "task_complete"))
    append(feeds / f"{CLOUD}.jsonl",
           dict(ts=t-35, id=CLOUD, parent=None, kind="thread_started", state="unknown"),
           dict(ts=t-34, id=CLOUD, parent=None, kind="turn_started", state="running"),
           dict(ts=t-29, id=WORKER, parent=CLOUD, kind="agent_spawned", state="unknown"),
           dict(ts=t-28, id=WORKER, parent=CLOUD, kind="agent_status", state="waiting"))
    return lead, child


@contextmanager
def server(folder):
    sessions, feeds, cache = [folder / name for name in ("sessions", "feeds", "cache")]
    for path in (sessions, feeds, cache):
        path.mkdir()
    # Explicit paths even at startup. Never probe the user's Codex home or journal.
    # Windows venv launchers proxy a subprocess. Use the interpreter directly for
    # the stdlib server so the process we wait for owns the temporary SQLite file.
    python = getattr(sys, "_base_executable", sys.executable) if sys.platform == "win32" else sys.executable
    command = [python, "-u", "-B", "swamhq.py", "--no-browser", "--port", "0",
               "--cache", str(cache), "--sessions", str(sessions), "--feeds", str(feeds),
               "--claude-projects", str(folder / "claude"), "--antigravity-brain", str(folder / "brain"),
               "--antigravity-feeds", str(folder / "antigravity")]
    with subprocess.Popen(command, cwd=ROOT, stdout=subprocess.PIPE, text=True,
                          creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)) as proc:
        try:
            line = proc.stdout.readline()
            match = re.search(r"http://127\.0\.0\.1:\d+/", line)
            assert match, f"Unexpected server startup output: {line!r}"
            yield match[0], sessions, feeds
        finally:
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait(timeout=5)


def poll(page):
    """Synchronize with the app's own recurring fetch, not a fixed sleep."""
    with page.expect_response(lambda r: "/api/events?" in r.url) as req:
        pass
    assert req.value.ok
    req.value.finished()


def wait_for_append(page, base, uid, kind):
    # The observer and viewer poll on independent clocks. Check the temporary
    # journal first, then wait for the UI's next fetch before testing its cursor.
    for _ in range(5):
        data = page.request.get(base + "api/events", headers={"X-SwamHQ": "observer"}).json()
        poll(page)
        if any(e["agent"] == uid and e["kind"] == kind for e in data["events"]):
            return
    raise AssertionError(f"Missing fixture event {kind} on {uid}")


def expect_stats(page, name, count):
    line = page.locator("#stats span").filter(has_text=name)
    expect(line.locator("b")).to_have_text(str(count))


def run(page, base, sessions, feeds):
    loc = page.locator
    page.goto(base + "?project=MockAlpha")
    expect(loc("#monitor strong")).to_have_text("LIVE")
    expect(loc("#projectName")).to_have_text("No projects")
    poll(page)
    lead, child = fixture(sessions, feeds)
    expect(loc("#projectName")).to_have_text("MockAlpha")
    expect(loc("#roster")).to_have_text("2 agents")
    expect_stats(page, "running", 2)
    expect(loc("#scene")).to_be_visible()
    page.wait_for_function("""() => {
      const c = document.getElementById('scene')
      const p = c.getContext('2d').getImageData(c.width/2, c.height/2, 1, 1).data
      return p[3] > 0
    }""")
    loc("#health").click()
    expect(loc("#panelBody")).to_contain_text("3 local thread logs")
    expect(loc("#panelBody")).to_contain_text("1 captured feed")
    loc("#closePanel").click()
    print("PASS empty startup, live discovery, floor rendering and source counts")

    loc("#warnings").click()
    loc("#panelBody .option").filter(has_text="Shared edit").click()
    expect(loc("#modalBody")).to_contain_text("Potential")
    expect(loc("#modalBody")).to_contain_text("jump.ts")
    loc("#closeModal").click()
    loc("#panelBody .option").filter(has_text="Test command failed").click()
    expect(loc("#modalBody")).to_contain_text("Recorded")
    loc("#modalBody").get_by_role("button", name="−30s").click()
    expect(loc("#monitor strong")).to_have_text("REPLAY")
    loc("#warnings").click()
    expect(loc("#panelBody")).not_to_contain_text("Test command failed")
    loc("#live").click()
    expect(loc("#monitor strong")).to_have_text("LIVE")
    print("PASS potential and recorded alerts, evidence rewind and live return")

    loc("#members").click()
    loc("#find").fill("reviewer")
    loc("#stateFilter").select_option(label="Has errors")
    loc("#roomFilter").select_option(label="QA lab")
    expect(loc("#directory .option")).to_have_count(1)
    loc("#directory .option").click()
    expect(loc("#inspector h2")).to_have_text("June")
    tabs = loc("#inspector [role=tab]")
    expect(tabs).to_have_count(9)
    for tab in tabs.all():
        tab.click()
        expect(tab).to_have_attribute("aria-selected", "true")
        expect(loc("#ip-panel")).to_be_visible()
        assert loc("#ip-panel").inner_text().strip()
    inspector = loc("#inspector")
    inspector.get_by_role("tab", name="Task", exact=True).click()
    inspector.get_by_role("button", name="Preview", exact=True).first.click()
    expect(loc("#modalBody")).to_contain_text(TASK)
    loc("#closeModal").click()
    inspector.get_by_role("tab", name="Terminal").click()
    event = inspector.locator("details").filter(has_text="Test command failed").first
    event.locator("summary").click()
    expect(event).to_contain_text("npm test")
    event.get_by_role("button", name="Preview").first.click()
    expect(loc("#modalBody")).to_contain_text(FAILURE)
    loc("#closeModal").click()
    inspector.get_by_role("button", name="Pin", exact=True).click()
    expect(loc("#pins button")).to_have_count(1)
    loc("#pins button").click()
    inspector.get_by_role("button", name="Follow", exact=True).click()
    expect(loc("#camera")).to_contain_text("Following")
    inspector.get_by_role("button", name="Close agent inspector").click()
    loc("#fit").click()
    print("PASS filters, all inspector tabs, safe previews, pinned camera and follow")

    loc("#play").click()
    expect(loc("#monitor strong")).to_have_text("REPLAY")
    stopped = loc("#time").inner_text()
    append(child, msg(time.time()+.05, "task_complete"))
    child_snapshot = child.read_bytes(), child.stat().st_mtime_ns
    wait_for_append(page, base, CHILD, "turn_completed")
    expect_stats(page, "completed", 0)
    expect(loc("#time")).to_have_text(stopped)
    loc("#live").click()
    expect_stats(page, "completed", 1)
    loc("#back").click()
    expect_stats(page, "completed", 0)
    loc("#speed").select_option("50")
    loc("#play").click()
    expect(loc("#monitor strong")).to_have_text("LIVE")
    expect_stats(page, "completed", 1)
    loc("#jumps").click()
    loc("#panelBody select").select_option(label="Tests")
    loc("#panelBody input").fill("jump.ts")
    loc("#panelBody .option").filter(has_text="Test command failed").click()
    expect(loc("#monitor strong")).to_have_text("REPLAY")
    expect(loc("#inspector h2")).to_have_text("June")
    inspector.get_by_role("button", name="Close agent inspector").click()
    loc("#live").click()
    print("PASS pause while recording, rewind, 50x playback and file event jump")

    loc('[data-view="hierarchy"]').click()
    expect(loc(".v-node-main")).to_have_count(2)
    loc(".v-input").fill("June")
    expect(loc(".v-summary")).to_contain_text("1 of 2")
    loc(".v-node-main").filter(has_text="June").click()
    expect(loc("#inspector h2")).to_have_text("June")
    inspector.get_by_role("button", name="Close agent inspector").click()
    loc('[data-view="analytics"]').click()
    expect(loc(".v-bin")).to_have_count(48)
    loc(".v-bin:enabled").first.click()
    expect(loc("#monitor strong")).to_have_text("REPLAY")
    loc("#live").click()
    loc('[data-view="campus"]').click()
    expect(loc(".v-tile")).to_have_count(3)
    loc(".v-tile").filter(has_text="Cloud").click()
    expect(loc("#roster")).to_have_text("2 agents")
    expect_stats(page, "waiting", 1)
    expect_stats(page, "running", 1)
    loc("#project").click()
    loc("#panelBody .option").filter(has_text="MockBeta").click()
    expect_stats(page, "completed", 1)
    expect(loc("#empty")).to_be_visible()
    loc("#project").click()
    loc("#panelBody .option").filter(has_text="MockAlpha").click()
    print("PASS hierarchy search, analytics, campus, project switching and cloud feed")

    loc("#settings").click()
    page.get_by_role("button", name="Demo · 18 agents").click()
    expect(loc("#projectName")).to_have_text("Demo studio")
    expect(loc("#roster")).to_have_text("18 agents")
    expect(loc("#monitor strong")).to_contain_text("DEMO")
    t = time.time()
    append(lead, item(t, "SubAgentActivity", kind="started", agent_thread_id=LATE))
    append(sessions / "rollout-late.jsonl",
           record(t, "session_meta", id=LATE, cwd=WORKSPACE, session_id=LEAD,
                  parent_thread_id=LEAD, agent_nickname="Moss"),
           msg(t+.01, "task_started"), msg(t+.02, "exec_approval_request"))
    loc('[data-view="campus"]').click()
    wait_for_append(page, base, LATE, "approval")
    expect(loc(".v-tile")).to_have_count(1)
    expect(loc(".v-tile")).to_contain_text("Demo studio")
    expect(loc("body")).not_to_contain_text("MockAlpha")
    loc("#monitor").click()
    expect(loc("#projectName")).to_have_text("MockAlpha")
    expect(loc("#roster")).to_have_text("3 agents")
    expect_stats(page, "requests", 1)
    loc("#settings").click()
    page.get_by_role("button", name="Stress test · 100").click()
    expect(loc("#roster")).to_have_text("100 agents")
    expect(loc("#scene")).to_be_visible()
    loc("#monitor").click()
    expect(loc("#roster")).to_have_text("3 agents")
    print("PASS demo isolation, live arrivals during demo, approvals and 100-agent mode")

    headers = {"X-SwamHQ": "observer"}
    assert page.request.get(base+"api/events").status == 403
    snapshot = page.request.get(base+"api/events", headers=headers)
    assert snapshot.ok
    assert len(snapshot.json()["agents"]) == 6
    for sensitive in (TASK, FAILURE, "DO_NOT_DISPLAY", "demo-001"):
        assert sensitive not in snapshot.text()
    page.reload()
    expect(loc("#roster")).to_have_text("3 agents")
    expect(loc("#projectName")).to_have_text("MockAlpha")
    assert child_snapshot == (child.read_bytes(), child.stat().st_mtime_ns)
    print("PASS observer header, metadata-only snapshots, reload and unchanged monitored file")


def main():
    expect.set_options(timeout=8000)
    errors = []
    with TemporaryDirectory(prefix="swamhq-smoke-") as folder:
        with server(Path(folder)) as (base, sessions, feeds), sync_playwright() as playwright:
            browser = playwright.chromium.launch(channel="msedge", headless=True)
            try:
                page = browser.new_page(viewport={"width": 1536, "height": 864})
                page.set_default_timeout(8000)
                page.on("pageerror", lambda exc: errors.append(str(exc)))
                page.on("console", lambda msg: errors.append(msg.text) if msg.type == "error" else None)
                page.route("**/*", lambda route: route.continue_() if route.request.url.startswith(base)
                           else route.abort())
                run(page, base, sessions, feeds)
            finally:
                browser.close()
                if errors:
                    print("Browser errors:", *errors, sep="\n", file=sys.stderr)
    assert not errors, "Unexpected browser errors"
    print("PASS no browser errors, closed test monitor and removed temporary data")


if __name__ == "__main__":
    main()

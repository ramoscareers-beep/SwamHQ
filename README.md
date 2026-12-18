# SwamHQ

Watch **Codex, Claude Code and Google Antigravity** work in a pixel-art office. Follow an agent to its desk, see who it delegated to, or rewind to the moment a test failed. Your agents keep working while you watch.

**[Download for Windows x64](https://github.com/ramoscareers-beep/SwamHQ/releases/latest/download/SwamHQ-Windows-x64.zip)**  ·  [Release notes and checksum](https://github.com/ramoscareers-beep/SwamHQ/releases/latest)  ·  [Run from source](#run-from-source)

![SwamHQ demo office with 18 simulated agents working across development, research, QA and other rooms](docs/office.png)

*The screenshot shows the built-in 18-agent demo. You can try it without connecting an account.*

## Get started

1. Download **SwamHQ-Windows-x64.zip**, right-click it and choose **Extract All**.
2. Open the extracted folder and double-click **Launch SwamHQ.cmd**. You can also open **dist → SwamHQ.exe** directly. The desktop app uses [Microsoft Edge WebView2](https://developer.microsoft.com/microsoft-edge/webview2/). No Python installation is required for the Windows download.
3. Open **Sources** to check which sessions were found. Use the project picker at the top left to switch offices, or **Campus** to see them together. The first scan indexes older records in the background.
4. If you have no local logs yet, choose **Try demo**. You can also open **Preferences → Demo · 18 agents**. Click **Exit demo** to return to your sessions.

The Windows build is unsigned. Download it from this repository and compare `Get-FileHash .\SwamHQ-Windows-x64.zip -Algorithm SHA256` with `SHA256SUMS.txt` on the release page.

## Connect your agents

Run SwamHQ under the same OS account as the agents. Opening the viewer makes **no model calls**, uses no agent credits and requires no API keys. It can find sessions that started before you opened it. You don't need to install anything in the project you are monitoring.

| Agent | What SwamHQ reads automatically | What you can see |
| --- | --- | --- |
| **Codex** | `~/.codex/sessions` or `$CODEX_HOME/sessions` | Local rollouts, recorded subagents, tool activity, file references, tests and usage when reported |
| **Claude Code** | `~/.claude/projects` or `$CLAUDE_CONFIG_DIR/projects` | [Session transcripts](https://code.claude.com/docs/en/how-claude-code-works#work-with-sessions), [nested subagent files](https://code.claude.com/docs/en/sub-agents#resume-subagents), tool requests, errors and explicit end-of-turn signals |
| **Google Antigravity** | `~/.gemini/antigravity/brain` | Local App transcripts under **Local conversations**. Use [optional hooks or CLI capture](docs/antigravity.md) for workspace grouping and reported subagent links. |

Local transcript formats can change. SwamHQ shows a conversation independently when the transcript doesn't establish its parent. A tool request alone does not establish that a file changed. A worker that goes silent for five minutes moves to **Quiet** in the directory. Missing logs, oversized records and absent stop signals can leave gaps.

### Hosted sessions

The standalone viewer cannot passively attach to an existing cloud-only chat. If your agent is on another machine, run the viewer where its local transcripts are available. Avoid exposing the viewer port over the network.

For a **new Codex Cloud job**, a [compatible Codex CLI](https://github.com/openai/codex/pull/65586) can pipe events to SwamCapture. Check `codex exec --help` for `--cloud` and `--json` first. The following example **starts real work and can consume credits**. Run it only for a task you intend to launch, from its configured repository, replacing the example path with your extracted folder.

~~~powershell
codex exec --cloud --json "Your new task" | & "C:\Tools\SwamHQ\dist\SwamCapture.exe"
~~~

The pipe consumes standard output. SwamCapture writes validated event metadata to `~/.swamhq/feeds` using capture times. Only children identified by the stream can appear. A disconnected stream gives no proof of completion. The [Antigravity guide](docs/antigravity.md) covers that provider's optional collectors.

## Explore the office

- **Click an agent** to inspect its activity. Double-click to follow. **Agents** includes quiet and finished workers. **Hierarchy** shows recorded relationships.
- **Drag** or use **WASD** to pan, scroll to zoom, press **0** to fit the building and hold **Tab** to see links. Pin up to three camera views.
- **Space** pauses your view. Drag the timeline, use the flag to jump to an event, then select **Go live** to catch up. The time range menu can load older history.
- **Analytics** summarizes recorded activity. **Alerts** flags possible conflicts for review. Rooms, movement and status labels are interpretations of the available records.

## Run from source

The browser version uses Python 3.11 or later and its standard library. Download the [source ZIP](https://github.com/ramoscareers-beep/SwamHQ/archive/refs/heads/main.zip), extract it, and run this in the folder containing `swamhq.py`.

~~~sh
python swamhq.py
~~~

Use `python3` if needed on macOS or Linux. Your default browser opens at [127.0.0.1:8765](http://127.0.0.1:8765/). Press **Ctrl+C** in that terminal to stop the viewer. Closing the browser tab alone leaves the local observer running.

| Option | Example |
| --- | --- |
| Observe one provider with its own index | `--only claude`, `--only codex` or `--only antigravity` |
| Choose a custom transcript folder | `--sessions PATH`, `--claude-projects PATH` or `--antigravity-brain PATH` |
| Choose a capture folder | `--feeds PATH` or `--antigravity-feeds PATH` |
| Select an initial project | `--project Example` |
| Choose another port or local index directory | `--port 8766` or `--cache PATH` |

These options also work with `.\dist\SwamHQ.exe` from PowerShell. Run `python swamhq.py --help` for all options.

## Privacy

SwamHQ reads local session files and writes its own SQLite index under `%LOCALAPPDATA%\SwamHQ` on Windows or `~/.local/share/SwamHQ` elsewhere. It binds to `127.0.0.1`. Other programs on your computer can access the service. Treat project paths, agent names, timestamps, file references and IDs as sensitive.

The index excludes raw prompts, reasoning and terminal output. Local Codex previews can read filtered excerpts on demand. Filters may miss private information. Use the demo for public screenshots and never upload real logs to an issue. To clear saved history, close the observer and remove its SQLite index and matching `-wal` and `-shm` files. Available source files can be indexed again on the next launch. Optional collector feeds persist under `~/.swamhq`.

## Tests and Windows packaging

Browser tests use temporary synthetic data and Microsoft Edge. The Windows build needs 64-bit Python, Node.js and PowerShell.

~~~powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
.\.venv\Scripts\python.exe -B tests/browser_smoke.py
.\build.ps1
.\.venv\Scripts\python.exe -B tools/package_release.py
~~~

`build.ps1` runs the Python and JavaScript tests before building the viewer and collector. The packaging step writes the ZIP and checksum under `dist`. The test suite uses simulated Claude Code, Antigravity hook and Cloud CLI records. No paid agent task is required.

## Permission to use

You may download and run SwamHQ for your own agents. Other rights are reserved. See the [license](LICENSE). SwamHQ is an independent project.

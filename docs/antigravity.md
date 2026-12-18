# Google Antigravity capture

**Try opening SwamHQ first.** The viewer looks for local App transcripts at `~/.gemini/antigravity/brain/<uuid>/.system_generated/logs/transcript.jsonl`. This is best-effort discovery because the record format may change. When both sources exist for a conversation, SwamHQ prefers the capture feed.

Use one of these optional collectors for **future activity** if local transcripts are unavailable or incomplete. Neither connects to a running agent. Each records event time, conversation and root UUIDs, a workspace fingerprint and a fixed action category in `~/.swamhq/antigravity/<uuid>.jsonl`. The folder is local to the account running the collector. Run SwamHQ under the same account.

## App, IDE or CLI hooks

1. Choose a trusted, stable location for the collector. The example assumes `C:\Tools\SwamHQ\dist\SwamCapture.exe`. Replace every command with your actual absolute path. For a source checkout, use an absolute path to Python and to `cloud_capture.py`, for example `/opt/swamhq/.venv/bin/python /opt/swamhq/cloud_capture.py --antigravity`. Quote paths containing spaces inside the JSON string, for example `"\"C:\\My Tools\\SwamCapture.exe\" --antigravity"`.
2. Choose **one** scope. Use `~/.gemini/config/hooks.json` for all workspaces, or `.agents/hooks.json` inside one trusted workspace to limit capture to that project. On Windows, `~` means your user profile. Back up any existing file. For an existing JSON object, merge only the new `swamhq` entry into it and preserve other entries. For a new file, create the parent folder if needed and use the entire object below.

~~~json
{
  "swamhq": {
    "SessionStart": [
      { "type": "command", "command": "C:\\Tools\\SwamHQ\\dist\\SwamCapture.exe --antigravity", "timeout": 5 }
    ],
    "PreInvocation": [
      { "type": "command", "command": "C:\\Tools\\SwamHQ\\dist\\SwamCapture.exe --antigravity", "timeout": 5 }
    ],
    "PostToolUse": [
      { "matcher": "*", "hooks": [
        { "type": "command", "command": "C:\\Tools\\SwamHQ\\dist\\SwamCapture.exe --antigravity", "timeout": 5 }
      ] }
    ],
    "Stop": [
      { "type": "command", "command": "C:\\Tools\\SwamHQ\\dist\\SwamCapture.exe --antigravity", "timeout": 5 }
    ]
  }
}
~~~

3. Open a new Antigravity session. In the CLI, use `/hooks` to check that the entry loaded. When you next use Antigravity, check for a growing JSONL file in the capture folder and look for the conversation in SwamHQ. The collector stays silent even on a write failure. Check path quoting, folder permissions and hook timeouts if no file appears.
4. To stop capturing, remove only the `swamhq` entry or add `"enabled": false` inside it. Already recorded events remain on disk.

Antigravity sends the command a JSON object which can contain prompts, arguments, results and paths. The collector discards that text and emits no policy decisions. Hooks run synchronously and can add latency, especially with the single-file Windows executable. Omit `PreInvocation` if model-call updates are too frequent.

Google's [native hooks reference](https://antigravity.google/docs/hooks/) describes configuration and platform support. The App from v2.38.0 and CLI from v1.5.22 supply `rootConversationId`. SwamHQ links each child to that top-level conversation. Deeper parentage is unavailable from this field. Without a root ID, conversations appear independently.

## One new headless CLI run

Use this option **instead of hooks** for a single job. This example launches an actual Antigravity task and may consume model usage. The pipe consumes standard output, including the final response. Choose hooks if you need the CLI's normal output.

~~~powershell
agy -p "Your new task" --output-format stream-json | & "C:\Tools\SwamHQ\dist\SwamCapture.exe" --antigravity
~~~

From a source checkout on macOS or Linux, substitute `python3 /absolute/path/to/cloud_capture.py --antigravity` after the pipe.

The collector expects Google's [headless stream format](https://antigravity.google/docs/cli/headless/) with `init`, `step_update` and `result`. It shows children explicitly listed under `subagent_info.subagents`. A spawn alone gives no evidence of subsequent child activity. A disconnected stream leaves the outcome unknown. Payloads over 8 MiB and malformed records may be skipped. Capture was tested against synthetic examples without starting paid sessions.

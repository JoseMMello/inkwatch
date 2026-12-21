<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo-dark.svg">
    <img src="docs/logo.svg" alt="inkwatch" width="360">
  </picture>
</p>

<p align="center"><b>inkwatch — see what your coding agent did, and check it did it right.</b><br>
A live, local dashboard for Claude Code: the plan versus what really happened, skill references it skipped,
where it touched your system map, every file and command, with diffs.</p>

<p align="center">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-f7dc55?style=flat-square"></a>
  <img alt="Node >= 18" src="https://img.shields.io/badge/node-%3E%3D18-9bd486?style=flat-square">
  <img alt="Version 0.1.0" src="https://img.shields.io/badge/version-0.1.0-a5cbf0?style=flat-square">
  <img alt="Made for Claude Code" src="https://img.shields.io/badge/made%20for-Claude%20Code-f6b25e?style=flat-square">
  <img alt="Local-first" src="https://img.shields.io/badge/local--first-no%20cloud-cbb6ec?style=flat-square">
  <img alt="i18n: en, pt-BR" src="https://img.shields.io/badge/i18n-en%20%C2%B7%20pt--BR-f4adc4?style=flat-square">
  <a href="CONTRIBUTING.md"><img alt="PRs welcome" src="https://img.shields.io/badge/PRs-welcome-24222c?style=flat-square"></a>
</p>

<p align="center"><a href="README.pt-BR.md">Leia em português</a></p>

<p align="center"><img src="docs/demo.gif" alt="inkwatch live view: the agent plans, edits files, a test fails and is fixed, the task list fills up and a new file opens as a diff" width="900"></p>

**Contents:** [Getting started (5 minutes)](#getting-started-5-minutes) · [Features](#features) · [How it works](#how-it-works) · [Answering permission requests](#answering-permission-requests-from-the-panel) · [Remote viewing over Tailscale](#remote-viewing-over-tailscale) · [System map format](#system-map-format) · [Privacy & security](#privacy--security) · [Notes and limits](#notes-and-limits) · [Uninstall](#uninstall) · [Similar projects](#similar-projects) · [License](#license)

## Getting started (5 minutes)

You will type a few commands in the **terminal**, the window where you type commands instead of clicking.
On a Mac: press <kbd>Cmd</kbd> + <kbd>Space</kbd>, type `Terminal` and press <kbd>Enter</kbd>.

**1. Check you have what you need.** inkwatch needs **Node.js 18 or newer** and **Claude Code**. Type:

```bash
node -v
```

You should see something like `v20.11.0` (any number from 18 up). If you see "command not found", install Node from [nodejs.org](https://nodejs.org) and try again.

**2. Download inkwatch.** Either click the green **Code** button on this page → **Download ZIP** and unzip it, or type:

```bash
git clone https://github.com/JoseMMello/inkwatch.git
cd inkwatch
```

You should see a new `inkwatch` folder, and the terminal is now inside it. (If you used the ZIP, type `cd ` and drag the unzipped folder into the terminal, then press <kbd>Enter</kbd>.)

**3. Install the note-taker in one project.** inkwatch adds a **hook**: a small note-taker that writes down each thing the agent does. Pick the folder of a project you use with Claude Code (here `~/projects/my-app`) and type:

```bash
./install.sh --project ~/projects/my-app
```

You should see `Hook copied to …/.inkwatch/hook.mjs`, a list of lines starting with `+` and `Done.` Nothing else in your project changes; your own settings are kept (a backup is made first).

**4. Start the panel.**

```bash
node server.mjs
```

You should see `inkwatch at http://127.0.0.1:4777`. Leave this window open: closing it stops the panel.

**5. Open the page.** Open your browser at **http://127.0.0.1:4777**. You should see the empty panel, waiting:

<img src="docs/screenshots/tutorial-empty.png" alt="The empty panel saying Waiting for Claude" width="700">

**6. Use Claude Code as usual.** Open a **new** Claude Code session in that project (in the terminal, `cd ~/projects/my-app` then `claude`, or a new chat in VS Code) and ask anything, for example *"explain what this project does"*.

**7. Watch it appear.** The page fills up by itself: what you asked, the current task, each file read or changed, each command. The session shows up at the top; with **follow active** on, it jumps to the newest one:

<img src="docs/screenshots/tutorial-session.png" alt="The session picker at the top of the page" width="700">

Click any file to see its content, or its **diff** (what changed) if the agent edited it:

<img src="docs/screenshots/tutorial-file.png" alt="Clicking a file opens its diff next to the timeline" width="700">

**8. Stop or remove it.** To stop the panel, go back to its terminal window and press <kbd>Ctrl</kbd> + <kbd>C</kbd>. To remove the note-taker from the project:

```bash
./uninstall.sh --project ~/projects/my-app
```

You should see `Removed from …/settings.local.json`. To use inkwatch in **every** project instead, run `./install.sh` with no folder.

> **Something went wrong?**
> - **My session doesn't show up.** Hooks only load when a session starts: close Claude Code and start a **new** session in that project.
> - **The task list stays empty.** Newer models only use the task tool when it is enabled: start Claude Code with `CLAUDE_CODE_ENABLE_TODO_TOOLS=1 claude`.
> - **The page doesn't open.** Is the panel running? Its terminal window must stay open and show `inkwatch at http://127.0.0.1:4777`.
> - **"Port 4777 is already in use".** Start it on another port: `node server.mjs --port 4800` and open http://127.0.0.1:4800.

## Features

<table>
<tr>
<td width="50%" valign="top">
<h3>Live "Now" card and timeline</h3>
What you asked, the current task with progress, the last action, and every step with <b>why</b>: the sentence the agent wrote right before acting (read from its transcript).
<br><br><img src="docs/screenshots/live.png" alt="Now card and timeline with why lines">
</td>
<td width="50%" valign="top">
<h3>Files, content and diffs</h3>
A tree of every file read, created or edited. Click one for its content (Markdown rendered, the exact lines read highlighted) or its git diff.
<br><br><img src="docs/screenshots/diff.png" alt="File tree and a diff">
</td>
</tr>
<tr>
<td valign="top">
<h3>Plan vs execution</h3>
When the agent presents a plan, you see it, whether you approved it, and which files and commands it names were really touched or run, plus edits outside the plan.
<br><br><img src="docs/screenshots/plan.png" alt="Plan card with plan vs execution">
</td>
<td valign="top">
<h3>Skill references it skipped</h3>
Reads inside a skill folder are tagged; files a skill cites are tagged too; and if a cited reference was never opened, you get a warning.
<br><br><img src="docs/screenshots/skill-references.png" alt="Skill reference tags and the not-opened warning">
</td>
</tr>
<tr>
<td valign="top">
<h3>System map with the agent's path</h3>
Describe your services in a <code>system-map.json</code> and see which ones the agent read or edited, in order, plus possible drift between the map and the disk.
<br><br><img src="docs/screenshots/map.png" alt="System map with the session path lit up">
</td>
<td valign="top">
<h3>Setup: skills, memory, hooks</h3>
Project and user skills (what they are for, how often used), CLAUDE.md/AGENTS.md, subagents and hooks, plus starter skills you can create in one click (it always shows the exact path first).
<br><br><img src="docs/screenshots/setup.png" alt="Setup tab with starter skills">
</td>
</tr>
<tr>
<td colspan="2" valign="top">
<h3>Context and handovers</h3>
How full the conversation is (with the peak and a chart over the session), every compaction with the summary that replaced the conversation, and every handover to a subagent: what was sent, what came back, how full the sender and the agent were, and a warning when the agent compacted its own context or finished without a report.
<br><br><img src="docs/screenshots/context.png" alt="Context tab: fill level, a compaction with its summary and a handover to a subagent" width="760">
</td>
</tr>
<tr>
<td colspan="2" valign="top">
<h3>Sessions, task columns, agents and permission requests</h3>
The <b>board</b> tab lists every session on the side (state and task progress), shows the task list as three columns (Pending, In progress, Done) whose cards move as the agent works, and lists the session's subagents with what each one is doing now. Started with <code>--answer</code>, it also shows each permission request with <b>Allow</b> and <b>Deny</b> (see <a href="#answering-permission-requests-from-the-panel">below</a>).
</td>
</tr>
<tr>
<td colspan="2" valign="top">
<h3>Light, dark and your language</h3>
Follows your system theme (or pick one), works on a phone, and speaks English or Brazilian Portuguese (auto-detected, switch in the header). No CDN, fonts bundled, no dependencies.
<br><br><img src="docs/screenshots/live-dark.png" alt="Dark theme with a diff open" width="760">
</td>
</tr>
</table>

## How it works

```
Claude Code ──hook──▶ hook.mjs ──one JSON line per event──▶ ~/.inkwatch/events.jsonl
                                                                   │ (tail)
                    browser ◀──SSE (live events)── server.mjs ◀────┘
                            ◀──/diff /file /api/*── (reads git and project files on demand)
```

1. `install.sh` registers `hook.mjs` for the Claude Code hook events (`SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `PermissionRequest`, `Notification`, `Stop`, `SubagentStart`, `SubagentStop`, `SessionEnd`). It merges entries into the settings file, never replaces it, and keeps a backup.
2. For each event the hook appends one compact line to `events.jsonl` (about 30 ms, mostly Node startup). It never writes to stdout, never fails, always exits 0, so it cannot get in the agent's way.
3. `server.mjs` (Node, no dependencies) tails that file and streams it to the page over **Server-Sent Events**. Diffs, file contents, the "why" lines, skill references, plan vs execution, the context tab and the map are computed on demand.

Options: `node server.mjs --help` (`--port`, `--host`, `--allow-frame`, `--alias`, `--context-window`, `--answer`). Environment variables use the `INKWATCH_` prefix (`INKWATCH_PORT`, `INKWATCH_HOME`…); the older `AGENT_WATCH_` names still work. The data folder is `~/.inkwatch` (an existing `~/.agent-watch` from earlier versions is reused). CLI messages are in English, or Portuguese when your `LANG` starts with `pt`.

<details>
<summary><b>Use it with plan mode, step by step</b></summary>

1. Keep the panel open next to your editor.
2. Start in plan mode (<kbd>Shift</kbd>+<kbd>Tab</kbd> until "plan"): the agent only reads and proposes; the Now card shows **plan mode** and each read comes with its *why*.
3. When it presents the plan, the **Plan** card shows it; check in **Files** what it read first.
4. Approve and follow the execution: the card turns "approved at…", each edit appears right away and *plan vs execution* ticks off what was touched. Click a file to review the diff.
5. If something leaves the plan (a file under "edited outside the plan", a red command), interrupt (<kbd>Esc</kbd>) and steer.

In `claude -p` (headless) `ExitPlanMode` is not offered to the model, so there is no Plan card; through the Agent SDK it works normally.
</details>

## Answering permission requests from the panel

Off by default. Out of the box the hook only takes notes: it never writes to stdout and cannot change what the agent does.

```bash
node server.mjs --answer        # or INKWATCH_ANSWER=1
```

With `--answer`, when Claude Code is about to ask you for permission, the request shows at the top of the board tab with the tool, the command (or file) and **Allow** / **Deny**, and its session is highlighted in the side list.

- **The first answer wins.** Answer in the panel or in the terminal, whichever you reach first. If nobody answers within 5 minutes the panel lets go and the terminal prompt stays in charge.
- **Only from this machine.** Only a browser on the same machine, opened at `127.0.0.1`, can answer. A viewer over Tailscale sees the request read-only.
- **Nobody watching, nobody waiting.** With no panel open on this machine the hook returns at once.
- **Not for questions and plans.** `AskUserQuestion` and plan approval need more than yes or no, so they stay in the terminal.
- While it runs, the server keeps `~/.inkwatch/answer.json` (address and a per-run secret, readable only by you) so the hook can find it; the file is removed on exit.
- Needs the `PermissionRequest` hook entry: if you installed inkwatch before this feature, run `./install.sh` again. As with any hook change, it applies to new sessions.

## Remote viewing over Tailscale

Watch a session running on your laptop from another device on your own [Tailscale](https://tailscale.com) network. The log and the files **stay on the machine running the agent**: the other device only shows the page.

```bash
scripts/start-remote.sh                          # listens only on this machine's Tailscale IP
# it prints a URL like http://100.x.y.z:4777/?k=… : open it on your other device
scripts/start-remote.sh https://dashboard.example   # also allow this origin to embed the panel in an iframe
scripts/launchagent.sh install                   # optional (macOS): start it at every login
scripts/launchagent.sh url                       # print the URL again
```

Or by hand: `node server.mjs --host "$(tailscale ip -4)" [--allow-frame https://dashboard.example]`.

Security notes:
- Off loopback **every** request (page, SSE, diffs, contents, setup, writes, even fonts) needs the access key from `~/.inkwatch/access-key` (created on first run, mode 0600), compared in constant time. Without it: 401 and no data.
- The key travels in the URL (`?k=`). On a direct visit it becomes an HttpOnly cookie and is removed from the address bar; inside an iframe the page sends it with each request. `Referrer-Policy: no-referrer` keeps it out of links. Treat the URL like a password; rotate it with `rm ~/.inkwatch/access-key` and a restart.
- It listens **only** on the Tailscale IP. `--host 0.0.0.0` is refused unless you add `--allow-all-interfaces` (not recommended). The `Host` header is checked against DNS rebinding.
- **No page can embed the panel** (`X-Frame-Options: DENY`, `frame-ancestors 'none'`) unless you pass an origin with `--allow-frame`; then only that origin can.

## System map format

Put a `system-map.json` at the project root (or up to two folders above, for a folder of several repositories). A complete example lives in [`examples/demo-shop`](examples/demo-shop/system-map.json).

```json
{
  "name": "demo-shop",
  "services": [
    { "id": "web", "name": "Storefront", "path": "web/", "kind": "frontend",
      "description": "what it does", "contract": "api/openapi.yaml",
      "agents_md": "web/AGENTS.md", "owner": "storefront team" }
  ],
  "links": [
    { "from": "web", "to": "api", "type": "http", "label": "POST /orders" }
  ]
}
```

<details>
<summary><b>Field reference and what the tab shows</b></summary>

- `id` (required, unique: letters, digits, `-`, `_`), `name` and `kind` (required). `kind`: `frontend`, `backend`, `worker`, `external`, `infra`, `data`.
- `path` (required): relative to the folder of `system-map.json`, never leaving it. A folder (a whole repository, or a monorepo subfolder), a file, or a **list** of them; `"."` is the whole folder. The most specific path wins when paths overlap.
- Optional: `description`, `contract` (OpenAPI, a types file…), `agents_md` (a `.md`; without it, `<service folder>/AGENTS.md` is used if present), `owner`, `repo`, `url`. Your own fields: `x-<name>`.
- `links`: `from`/`to` must be existing, different ids; `type`: `http`, `event`, `queue`, `nginx`, `db`, `cms`, `other` (event and queue are drawn dashed); `label`, `description` optional.
- Validation is strict; errors are listed in the tab with their location (`services[2].id`) and whatever is valid is still drawn.

The tab shows a layered graph (computed on the server, no library) with pan and zoom, which services the session read or edited (yellow, with counters) and the last one (green dot), the **session path** in order, a side panel per service (description, links, contract, the rendered AGENTS.md, the files the agent touched there) and **possible drift**: project folders missing from the map, services whose path does not exist, files touched outside any service. Without a map it lists the project-like child folders and offers to create a starter `system-map.json` (it shows the exact path and writes only if the file does not exist).
</details>

## Privacy & security

- **Local only.** Nothing leaves your machine: no telemetry, no CDN, no external requests. The server listens on `127.0.0.1` by default.
- **What is recorded** (one JSON line per event in `~/.inkwatch/events.jsonl`): time, session id, folder, event and tool, the file path (and created/edited, the line range of a Read), Bash command and description, search pattern, URL, task list, skill name, your prompt (cut at 600 characters), success/error and exit code, machine name, git branch, `CLAUDE_CODE_ENTRYPOINT`, the transcript path and, for `ExitPlanMode`, the plan text (up to 12,000 characters).
- **What is not recorded:** file contents and command output.
- **Redaction:** obvious secrets in commands and texts (tokens, `password=`, `Authorization:`, long hex/base64, keys like `sk-…`, `ghp_…`, `AKIA…`) become `[redacted]`. It is a best-effort filter, not a guarantee.
- The *why* lines are read by the server on demand from the transcript Claude Code itself writes, only from `.jsonl` files inside your Claude folder (`~/.claude`, symlinks resolved), and are never written to the log.
- The **context** tab reads the same transcript, and the transcripts of the session's subagents next to it (`<session>/subagents/`), under the same rule. It shows the compaction summaries and the prompts and reports exchanged with subagents (redacted, cut at 16,000 to 24,000 characters); they are sent to the page on demand and never written to the log.
- The page reads project files only to show them, only inside the session folder (symlinks pointing outside are refused), text up to 300 KB.
- Writes from the Setup and map tabs need a per-run token, check the `Origin` and only create files inside the project (`.claude/skills/<name>/SKILL.md`, with a `.bak` before overwriting; `AGENTS.md`, `CLAUDE.md`, `system-map.json` only if they do not exist).
- The log may contain paths and commands from your company's repositories: it lives outside any repo, but **never commit it** or attach it to a ticket. Delete it any time with `rm ~/.inkwatch/events.jsonl` (the page notices and starts over).

## Notes and limits

- **CLAUDE.md is not shown as a read.** Claude Code loads `CLAUDE.md` by itself at session start, outside the Read tool, so the panel cannot prove it was used. `AGENTS.md` is loaded only when there is no `CLAUDE.md`/`CLAUDE.local.md`, or when `CLAUDE.md` imports it with `@AGENTS.md` ([docs](https://code.claude.com/docs/en/memory)).
- **Task list:** on newer models the task tools are off unless you start Claude Code with `CLAUDE_CODE_ENABLE_TODO_TOOLS=1`; without them the Current task card stays empty.
- **"Opened by" labels** come from `CLAUDE_CODE_ENTRYPOINT`: `cli` (terminal), `sdk-cli` (`claude -p`), `sdk-ts`/`sdk-py` (Agent SDK), `claude-vscode`, `claude-desktop`, `claude-code-github-action`, `mcp`. Unknown values are shown raw.
- Skill references, plan vs execution and drift are **heuristics** (text matching) and are labelled as such in the UI.
- Subagent actions have no *why* (their text lives in another transcript).
- **Context size** is what the model received on each request (input plus cached tokens), as written in the transcript. The transcript does not say the model's window, so the percentage assumes 200k tokens, or 1M once a session goes past 200k; set it with `--context-window <tokens>`. The page says when the window is assumed.
- **Agents** are read from the subagent transcripts every few seconds. "Quiet" means the agent has not finished and wrote nothing for 5 minutes: a long command, a wait, or a run that was cut off.
- Hooks apply to **new** sessions only.

## Uninstall

```bash
./uninstall.sh                         # removes only inkwatch's entries from ~/.claude/settings.json
./uninstall.sh --project ~/projects/my-app   # or from that project's .claude/settings.local.json
scripts/launchagent.sh uninstall       # if you enabled start at login
rm -rf ~/.inkwatch                     # optional: the hook copy, the log and the access key
```

## Similar projects

- [disler/claude-code-hooks-multi-agent-observability](https://github.com/disler/claude-code-hooks-multi-agent-observability): real-time monitoring for Claude Code agents through hook event tracking.
- [simple10/agents-observe](https://github.com/simple10/agents-observe): real-time observability of Claude Code sessions and multi-agents.
- [NirDiamant/claude-watch](https://github.com/NirDiamant/claude-watch): real-time observability dashboard for Claude Code, with project logic visualization and search.
- [MrArcher23/arrow](https://github.com/MrArcher23/arrow): lightweight desktop audit viewer for the files Claude Code touched, with diffs per session.

## Contributing

Bug reports, translations and pull requests are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md) (it includes how to add a language).

## License

[MIT](LICENSE) © 2026 JoseMMello. The bundled fonts, Patrick Hand and Nunito, are under the SIL Open Font License 1.1 ([`public/fonts/OFL-*.txt`](public/fonts)).

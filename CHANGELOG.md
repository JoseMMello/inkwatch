# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

- **Live** tab, new layout: a side list of every session (project, first request, state, task progress; a session waiting for permission is highlighted) replaces the session picker on wide screens; the task list became three columns (Pending, In progress, Done) where cards move as the agent works; and a new **Agents** card lists the session's subagents with type, state (running, quiet, finished), duration, tool calls and what each one is doing now. Agents are read from the transcripts (`GET /api/agents`), so one that started before the hook was installed is listed too.
- **Answer permission requests from the panel** (off by default): start the server with `--answer` (`INKWATCH_ANSWER=1`) and each permission request shows with its command and **Allow** / **Deny**. The first answer wins, in the panel or in the terminal. Only a browser on the same machine, at `127.0.0.1`, can answer; a remote viewer sees the request read-only. The hook now registers `PermissionRequest` (and `SubagentStart`): run `./install.sh` again to pick them up. Without `--answer` the hook still never writes to stdout.
- New **context** tab, read from the session transcript: how full the main conversation is (last request, peak, a chart over the session), every compaction with its trigger, size before and after and the summary that was kept, and every handover to a subagent with what was sent, what came back, how full the sender and the agent were, and warnings when the agent compacted its own context, got close to its window or finished without a report. Messages sent to running agents are listed too. New `--context-window <tokens>` option (`INKWATCH_CONTEXT_WINDOW`) for when the assumed window (200k, or 1M past 200k) is wrong.
- Diff panel: the reason of each edit of the session (the same "why" as the timeline) is shown inside the diff, right above the first line that edit changed. Reasons whose position is unknown are listed above the diff.
- Plan vs execution: a planned command is matched by whole words, and the short fallback keeps the script name of `npm run <script>` (and the like), so `npm run lint` or `npm run build-docs` no longer counts as running `npm run build`. The fallback keeps the first option of commands like `tsc --noEmit` and recognises `npm run --prefix DIR SCRIPT`. A planned command that was run exactly as written always counts, whatever options it carries.

## [0.1.0] - 2026-12-06

First public release.

### Added
- Claude Code hook (`hook.mjs`) that appends one compact JSON line per event, with best-effort secret redaction; installer that merges into `settings.json` (per project or global) with a backup, and an uninstaller.
- Local server with live updates over SSE, and a dependency-free dashboard:
  - **Live**: "where this session is", Now card (request, current task, last action), file tree, timeline with filters and the "why" behind each action (from the session transcript), file viewer (Markdown rendering, highlighted read ranges) and git diffs.
  - **Plan vs execution** for `ExitPlanMode` plans (approved / not approved / waiting), and skill references with a warning when a cited reference was never opened.
  - **Map**: `system-map.json` services and links drawn as a layered graph, with the session's path, per-service panel (AGENTS.md, contract, touched files) and possible drift; a starter map for projects without one.
  - **Setup**: project and user skills with usage counts, SKILL.md editor, starter skills, CLAUDE.md/AGENTS.md, subagents and hooks.
- Remote viewing over Tailscale with an access key, Host checks and an opt-in `frame-ancestors` origin; optional macOS LaunchAgent.
- Internationalisation: English (default) and Brazilian Portuguese, auto-detected with a switch in the header; dates and numbers via `Intl`; server errors returned as codes and translated in the page; CLI messages in Portuguese when `LANG` starts with `pt`.
- `examples/demo-shop`, a small fictional multi-service project used by the tests and the README media.

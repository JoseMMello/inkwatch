#!/usr/bin/env node
// inkwatch hook: reads the JSON Claude Code sends on stdin and appends ONE compact line to
// events.jsonl. Never throws, always exits 0, and writes nothing to stdout, so it never interferes
// with the agent (on UserPromptSubmit/SessionStart stdout would become context).
//
// One exception, and only when you ask for it: with the server started with --answer, a
// PermissionRequest is also sent to the board and the hook waits for your Allow / Deny there. Then,
// and only then, it prints the decision. Without --answer (no answer.json next to the log), with
// the board closed, or when you answer in the terminal first, it prints nothing, as always.
//
// Where the log goes (first that is set):
//   $INKWATCH_LOG  >  $INKWATCH_HOME/events.jsonl  >  <folder of this file>/events.jsonl
//   (the old AGENT_WATCH_LOG / AGENT_WATCH_HOME names are still accepted)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const done = () => process.exit(0);
process.on('uncaughtException', done);
process.on('unhandledRejection', done);
// If stdin never closes, we do not hold up the agent.
const guard = setTimeout(done, 3000);
guard.unref();

function logPath() {
  const env = process.env;
  const log = env.INKWATCH_LOG || env.AGENT_WATCH_LOG;
  if (log) return log;
  const home = env.INKWATCH_HOME || env.AGENT_WATCH_HOME;
  if (home) return path.join(home, 'events.jsonl');
  return path.join(path.dirname(fileURLToPath(import.meta.url)), 'events.jsonl');
}

// ---------- truncate and hide secrets ----------
const cut = (s, n) => {
  if (s == null) return undefined;
  s = String(s);
  return s.length > n ? s.slice(0, n) + `… (+${s.length - n})` : s;
};

// ---- start of rules (keep identical to lib/redact.mjs; test/unit.mjs checks) ----
const SECRET_RULES = [
  // Auth headers: Authorization: Bearer xxx / Basic xxx
  [/((?:proxy-)?authorization|x-api-key|api-key|cookie|set-cookie)(\s*[:=]\s*)("[^"]*"|'[^']*'|(?:bearer|basic|token)\s+[^\s"';&|]+|[^\s"';&|]+)/gi, '$1$2[redacted]'],
  [/\bbearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer [redacted]'],
  // key=value and key: value with suspicious names (PASSWORD=..., --token xyz, api_key: ...)
  [/((?:^|[\s"'&?;,{(])[\w.-]*(?:passw(?:or)?d|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key)[\w.-]*["']?)(\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s"'&;,)}]+)/gi, '$1$2[redacted]'],
  // --password xyz, -p:  --token xyz
  [/((?:^|\s)--?[\w-]*(?:passw(?:or)?d|secret|token|api[_-]?key|access[_-]?key)[\w-]*)(\s+)("[^"]*"|'[^']*'|[^\s"';&|-][^\s"';&|]*)/gi, '$1$2[redacted]'],
  // user:password inside a URL
  [/(\b[a-z][a-z0-9+.-]*:\/\/)([^\s/:@]+):([^\s/@]+)@/gi, '$1$2:[redacted]@'],
  // Known token prefixes
  [/\b(sk-(?:ant-)?[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{16,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|npm_[A-Za-z0-9]{30,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/g, '[redacted]'],
  // Long hex (32+) and long base64 (40+)
  [/\b[0-9a-fA-F]{32,}\b/g, '[hex redacted]'],
  // long base64: only if some piece (between slashes) has 40+ chars with upper, lower and a digit.
  // So paths like /home/ana/project-2024/src/... are not mistaken for secrets.
  [/(?<![\w.-])[A-Za-z0-9+/_-]{40,}={0,2}(?![\w.-])/g, (m) => (m.split('/').some((p) => p.length >= 40 && /[0-9]/.test(p) && /[a-z]/.test(p) && /[A-Z]/.test(p)) ? '[base64 redacted]' : m)],
];
// ---- end of rules ----
function redact(s) {
  if (typeof s !== 'string' || !s) return s;
  for (const [re, rep] of SECRET_RULES) s = s.replace(re, rep);
  return s;
}
// Redact before truncating (truncating first could leave half a token visible).
const clean = (s, n) => (s == null ? undefined : cut(redact(String(s).slice(0, 20000)), n));

// ---------- build the event ----------
const FILE_TOOLS = new Set(['Read', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit']);

function fileOf(input) {
  return input.file_path || input.notebook_path || input.path || undefined;
}

// "Where this session runs": machine, git branch and how Claude Code was launched.
// CLAUDE_CODE_ENTRYPOINT comes from Claude Code itself (cli, sdk-cli, sdk-ts, sdk-py, claude-vscode…).
function where(o, h) {
  try { o.host = cut(os.hostname(), 120); } catch {}
  if (process.env.CLAUDE_CODE_ENTRYPOINT) o.entry = cut(process.env.CLAUDE_CODE_ENTRYPOINT, 60);
  if (h.cwd) {
    try {
      const b = execFileSync('git', ['-C', h.cwd, 'rev-parse', '--abbrev-ref', 'HEAD'], {
        timeout: 800, stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8', env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
      }).trim();
      if (b) o.branch = cut(b, 120);
    } catch {} // not a repo, git missing or slow: no branch
  }
}

function build(h) {
  const ev = h.hook_event_name || 'unknown';
  const input = h.tool_input && typeof h.tool_input === 'object' ? h.tool_input : {};
  const tool = h.tool_name;
  const o = {
    ts: new Date().toISOString(),
    sid: h.session_id,
    ev,
    cwd: h.cwd,
    proj: process.env.CLAUDE_PROJECT_DIR || undefined,
  };
  if (h.permission_mode) o.mode = h.permission_mode;
  if (h.agent_id) o.agent = { id: h.agent_id, type: h.agent_type };
  if (tool) o.tool = tool;
  if (h.tool_use_id) o.tid = h.tool_use_id;

  // PermissionRequest carries tool_name and tool_input like PreToolUse (but no tool_use_id)
  const isTool = ev === 'PreToolUse' || ev === 'PostToolUse' || ev === 'PostToolUseFailure' || ev === 'PermissionRequest';
  if (isTool) {
    if (FILE_TOOLS.has(tool)) {
      const f = fileOf(input);
      if (f) o.file = cut(f, 600);
      // Partial Read: keep offset/limit so the panel can highlight the lines read.
      if (tool === 'Read' && (Number.isFinite(input.offset) || Number.isFinite(input.limit))) {
        o.range = {};
        if (Number.isFinite(input.offset)) o.range.offset = Math.max(0, Math.trunc(input.offset));
        if (Number.isFinite(input.limit)) o.range.limit = Math.max(1, Math.trunc(input.limit));
      }
      if (ev === 'PreToolUse' && f && tool !== 'Read') {
        try { o.existed = fs.existsSync(path.resolve(h.cwd || '.', f)); } catch {}
      }
      if (tool === 'Write' && h.tool_response && typeof h.tool_response === 'object' && h.tool_response.type) {
        o.wtype = h.tool_response.type; // "create" | "update"
      }
    } else if (tool === 'Bash' || tool === 'PowerShell') {
      o.cmd = clean(input.command, 1200);
      if (input.description) o.desc = clean(input.description, 300);
      if (input.run_in_background) o.bg = true;
    } else if (tool === 'Grep' || tool === 'Glob') {
      o.pattern = clean(input.pattern, 300);
      if (input.path) o.path = cut(input.path, 400);
      if (input.glob) o.glob = cut(input.glob, 200);
    } else if (tool === 'WebFetch') {
      o.url = clean(input.url, 500);
    } else if (tool === 'WebSearch') {
      o.query = clean(input.query, 300);
    } else if (tool === 'Agent' || tool === 'Task') {
      o.sub = { desc: clean(input.description, 200), type: input.subagent_type || 'general-purpose' };
    } else if (tool === 'TodoWrite') {
      if (Array.isArray(input.todos)) {
        o.todos = input.todos.slice(0, 50).map((t) => ({ t: clean(t.content, 200), s: t.status, a: clean(t.activeForm, 200) }));
      }
    } else if (tool === 'TaskCreate' || tool === 'TaskUpdate') {
      // Claude Code sometimes gets id/task_id/active_form and corrects it; we read everything.
      const task = {
        id: input.taskId ?? input.id ?? input.task_id,
        subject: clean(input.subject, 200),
        active: clean(input.activeForm ?? input.active_form, 200),
        status: input.status,
      };
      const r = h.tool_response;
      if (r && typeof r === 'object' && r.task && r.task.id != null) task.id = r.task.id;
      if (task.id != null) task.id = String(task.id);
      o.task = task;
    } else if (tool === 'Skill') {
      o.target = cut(input.skill || input.name, 200);
    } else if (tool === 'ExitPlanMode') {
      // Checked in the hooks docs and a real session: Claude Code injects the plan (Markdown) and the
      // file path is in tool_input on PreToolUse; on PostToolUse (= plan approved) it comes in
      // tool_response.plan / filePath. Rejected plan: PreToolUse only, no Post.
      const r = h.tool_response && typeof h.tool_response === 'object' ? h.tool_response : {};
      const plan = input.plan || r.plan;
      if (plan) o.plan = clean(plan, 12000);
      const pf = input.planFilePath || r.filePath;
      if (pf) o.planFile = cut(pf, 600);
    } else if (typeof tool === 'string' && tool.startsWith('mcp__')) {
      o.target = cut(tool.split('__').slice(1).join(' · '), 200);
    }

    if (ev === 'PostToolUse') {
      o.ok = true;
      const r = h.tool_response;
      if (r && typeof r === 'object' && r.interrupted) o.ok = false;
      if (typeof r === 'string' && /^error/i.test(r)) o.ok = false;
      if (h.duration_ms != null) o.ms = h.duration_ms;
    }
    if (ev === 'PostToolUseFailure') {
      o.ok = false;
      const err = typeof h.error === 'string' ? h.error : (h.error ? JSON.stringify(h.error) : '');
      const m = /exit code\s+(-?\d+)/i.exec(err);
      if (m) o.exit = Number(m[1]);
      if (err) o.err = clean(err, 400);
      if (h.is_interrupt) o.interrupted = true;
      if (h.duration_ms != null) o.ms = h.duration_ms;
    }
  } else if (ev === 'UserPromptSubmit') {
    o.prompt = clean(h.prompt, 600);
    if (h.transcript_path) o.tp = cut(h.transcript_path, 600);
    where(o, h); // here too: resumed sessions without SessionStart still learn where they run
  } else if (ev === 'SessionStart') {
    if (h.source) o.source = h.source;
    if (h.model) o.model = typeof h.model === 'string' ? h.model : h.model.id || undefined;
    // Only the transcript path (the panel reads the assistant text from there, on demand, for the "why").
    if (h.transcript_path) o.tp = cut(h.transcript_path, 600);
    where(o, h);
  } else if (ev === 'SessionEnd') {
    if (h.reason) o.reason = h.reason;
  } else if (ev === 'Stop' || ev === 'SubagentStop' || ev === 'StopFailure') {
    if (h.last_assistant_message) o.msg = clean(h.last_assistant_message, 400);
    if (ev === 'Stop' && h.transcript_path) o.tp = cut(h.transcript_path, 600);
    if (h.error) o.err = clean(typeof h.error === 'string' ? h.error : JSON.stringify(h.error), 200);
  } else if (ev === 'SubagentStart') {
    // agent_id/agent_type already go in o.agent
  } else if (ev === 'Notification') {
    o.msg = clean(h.message, 300);
    if (h.notification_type) o.ntype = h.notification_type;
  } else if (ev === 'TaskCreated' || ev === 'TaskCompleted') {
    o.task = { id: h.task_id != null ? String(h.task_id) : undefined, subject: clean(h.task_subject, 200) };
  }
  return o;
}

// ---------- permission request: ask the board (only with --answer) ----------
// The server writes answer.json { url, secret } next to the log while it runs with --answer.
// The hook posts the request (the same redacted event it logs) and waits. Any failure, a missing
// file, an unreachable server or no answer in time means no decision: the terminal prompt decides.
const ASK_WAIT_MS = 5 * 60 * 1000 + 15000; // a little longer than the server holds a request
const ASK_SKIP = new Set(['AskUserQuestion', 'ExitPlanMode']); // these need an edited input, not yes/no
function askBoard(o, file) {
  let conf;
  try { conf = JSON.parse(fs.readFileSync(path.join(path.dirname(file), 'answer.json'), 'utf8')); } catch { return done(); }
  let u;
  try { u = new URL('/api/ask', conf.url); } catch { return done(); }
  if (u.protocol !== 'http:' || typeof conf.secret !== 'string' || !conf.secret) return done();
  clearTimeout(guard);
  setTimeout(done, ASK_WAIT_MS).unref();
  const body = JSON.stringify(o);
  const req = http.request(u, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), 'X-Inkwatch-Ask': conf.secret } }, (res) => {
    const parts = [];
    res.on('data', (c) => parts.push(c));
    res.on('error', done);
    res.on('end', () => {
      let behavior = null;
      try { if (res.statusCode === 200) behavior = JSON.parse(Buffer.concat(parts).toString('utf8')).behavior; } catch {}
      if (behavior !== 'allow' && behavior !== 'deny') return done();
      const decision = behavior === 'allow' ? { behavior } : { behavior, message: 'Denied by the user on the inkwatch board.' };
      process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision } }) + '\n', done);
    });
  });
  req.on('error', done);
  req.end(body);
}

// ---------- read stdin and write ----------
const chunks = [];
let size = 0;
process.stdin.on('data', (c) => {
  size += c.length;
  if (size <= 8 * 1024 * 1024) chunks.push(c); // giant payloads (Write of a huge file): cut
});
process.stdin.on('error', done);
process.stdin.on('end', () => {
  try {
    const raw = Buffer.concat(chunks).toString('utf8');
    let h;
    try { h = JSON.parse(raw); } catch { return done(); }
    if (!h || typeof h !== 'object') return done();
    const o = build(h);
    const line = JSON.stringify(o) + '\n';
    const file = logPath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, line, { mode: 0o600 });
    if (o.ev === 'PermissionRequest' && o.tool && !ASK_SKIP.has(o.tool)) return askBoard(o, file);
  } catch {}
  done();
});

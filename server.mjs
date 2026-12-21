#!/usr/bin/env node
// inkwatch server: listens on 127.0.0.1 by default, no dependencies, nothing leaves the machine.
// To watch from another machine (Tailscale): --host <tailscale-ip> [--allow-frame <origin>]; then every
// request requires the access key (<data folder>/access-key, normally ~/.inkwatch/access-key). See README, "Remote viewing over Tailscale".
//   GET /            the page
//   GET /file?session=…&file=…   read-only content (text, up to 300 KB) of a file inside the session folder
//   GET /fonts/*     bundled fonts (offline);  GET /locales/*.json  UI translations
//   GET /events      SSE: sends the whole log, then every new line
//   GET /diff?session=…&file=…   git diff of the file, only inside the session folder
//   GET /api/setup?session=…      skills, subagents, CLAUDE.md/AGENTS.md and hooks (project + user)
//   GET /api/skill?session=…&id=… content of a SKILL.md
//   GET /api/insights?session=…[&why=1]  "why" (from the transcript), skill references, plan vs execution
//   GET /api/context?session=…    "context" tab: how full the conversation is, compactions (with the summary that was
//                                 kept) and what was handed to each subagent and came back (lib/context.mjs)
//   GET /api/agents?session=…     "board" tab: the session's subagents, their state and what each one did last
//   POST /api/ask                 (hook only, with the secret from <data folder>/answer.json) a permission request
//                                 waiting for an answer; only with --answer (lib/asks.mjs)
//   POST /api/ask/answer          the panel's Allow / Deny: page token, and only from this machine
//   GET /api/map?session=…        "map" tab: system-map.json (session root or up to 2 folders above), validation,
//                                 layout, what the session did in each service and "possible drift"
//   GET /api/map/agents?session=…&id=…  AGENTS.md of a map service (.md only, inside the map folder)
//   POST /api/skill/save | /api/skill/new | /api/memory/new | /api/map/new   (require the page token)
// Errors carry a stable `code` (+ `params`) that the page translates; `error` is the English fallback.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import { scan, readSkill, saveSkill, createSkill, createMemory, Refused, CLAUDE_HOME } from './lib/setup.mjs';
import { newSummary, learnEvent, computeInsights, transcriptFor } from './lib/insights.mjs';
import { WhyCache } from './lib/transcript.mjs';
import { ContextCache, sessionContext, sessionAgents } from './lib/context.mjs';
import { Asks } from './lib/asks.mjs';
import { mapForSession, readAgentsDoc, createMap, MapRefused } from './lib/sysmap.mjs';
import { tr, BRAND } from './lib/cli-i18n.mjs';
import { envv, dataDir } from './lib/paths.mjs';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(HERE, 'public');
const ARGS = process.argv.slice(2);
const NAME = BRAND.name;
function opt(flag, env) {
  const i = ARGS.indexOf(flag);
  if (i >= 0) {
    if (i + 1 >= ARGS.length || ARGS[i + 1].startsWith('--')) { console.error(tr(`missing value after ${flag}`, `faltou o valor depois de ${flag}`)); process.exit(2); }
    return ARGS[i + 1];
  }
  return envv(env);
}
const flag = (f, env) => ARGS.includes(f) || /^(1|true|yes)$/i.test(envv(env) || '');
if (ARGS.includes('-h') || ARGS.includes('--help')) {
  console.log(tr(`${NAME}: ${BRAND.tagline}
usage: node server.mjs [options]
  --port <n>              port (INKWATCH_PORT, default 4777)
  --host <ip|name>        where to listen (INKWATCH_HOST, default 127.0.0.1). Off loopback the access key is required.
  --alias <name[,name]>   other names accepted in the Host header, e.g. the MagicDNS name (INKWATCH_HOST_ALIASES)
  --allow-frame <origin>  let this origin embed the dashboard in an iframe, e.g. http://100.x.y.z:4040
                          (INKWATCH_FRAME_ANCESTORS; several separated by spaces or commas)
  --require-key           require the key even on loopback (INKWATCH_REQUIRE_KEY=1; used by the tests)
  --context-window <n>    context window of the model, in tokens (INKWATCH_CONTEXT_WINDOW); without it the
                          "context" tab guesses 200k, or 1M once a session goes past 200k
  --answer                let the board answer the agent's permission requests (Allow / Deny). Off by default
                          (INKWATCH_ANSWER=1). Only a browser on this machine, at 127.0.0.1, can answer.
  --allow-all-interfaces  allow --host 0.0.0.0 / :: (not recommended: prefer the Tailscale IP)`,
  `${NAME}: veja o que o Claude Code está fazendo e confira se fez certo
uso: node server.mjs [opções]
  --port <n>              porta (INKWATCH_PORT, padrão 4777)
  --host <ip|nome>        onde escutar (INKWATCH_HOST, padrão 127.0.0.1). Fora do loopback exige chave.
  --alias <nome[,nome]>   outros nomes aceitos no cabeçalho Host, ex.: o nome MagicDNS (INKWATCH_HOST_ALIASES)
  --allow-frame <origem>  deixa esta origem embutir o painel num iframe, ex.: http://100.x.y.z:4040
                          (INKWATCH_FRAME_ANCESTORS; várias separadas por espaço ou vírgula)
  --require-key           exige a chave mesmo no loopback (INKWATCH_REQUIRE_KEY=1; usado nos testes)
  --context-window <n>    janela de contexto do modelo, em tokens (INKWATCH_CONTEXT_WINDOW); sem isso a aba
                          "contexto" supõe 200k, ou 1M quando a sessão passa de 200k
  --answer                deixa o quadro responder os pedidos de permissão do agente (Permitir / Negar).
                          Desligado por padrão (INKWATCH_ANSWER=1). Só um navegador nesta máquina, em 127.0.0.1, responde.
  --allow-all-interfaces  permite --host 0.0.0.0 / :: (não recomendado: prefira o IP do Tailscale)`));
  process.exit(0);
}
const PORT = Number(opt('--port', 'PORT')) || 4777;
const HOST = (opt('--host', 'HOST') || '127.0.0.1').trim().replace(/^\[|\]$/g, '');
const CONTEXT_WINDOW = Number(opt('--context-window', 'CONTEXT_WINDOW')) || 0;
if (CONTEXT_WINDOW && !(Number.isInteger(CONTEXT_WINDOW) && CONTEXT_WINDOW >= 1000)) { console.error(tr('--context-window expects a number of tokens, e.g. 200000', '--context-window espera um número de tokens, ex.: 200000')); process.exit(2); }
const HOME_DIR = dataDir();
const LOG = envv('LOG') || path.join(HOME_DIR, 'events.jsonl');
const ANSWER = flag('--answer', 'ANSWER');
const WILDCARD = ['0.0.0.0', '::', ''].includes(HOST);
if (WILDCARD && !flag('--allow-all-interfaces', 'ALLOW_ALL_INTERFACES')) {
  console.error(tr(`Refused: --host ${HOST || '(empty)'} would listen on every interface (coffee-shop Wi-Fi included).
Use this machine's Tailscale IP:  node server.mjs --host "$(tailscale ip -4)"   (or scripts/start-remote.sh)
If you really want every interface, also pass --allow-all-interfaces.`,
  `Recusado: --host ${HOST || '(vazio)'} escutaria em todas as interfaces (Wi-Fi do café incluso).
Use o IP do Tailscale desta máquina:  node server.mjs --host "$(tailscale ip -4)"   (ou scripts/start-remote.sh)
Se quiser mesmo todas as interfaces, passe também --allow-all-interfaces.`));
  process.exit(2);
}
const isLoopback = (h) => /^127\./.test(h) || h === '::1' || h === 'localhost';
const NEED_KEY = !isLoopback(HOST) || flag('--require-key', 'REQUIRE_KEY');
const urlHost = (h) => (h.includes(':') ? `[${h}]` : h);
const ALIASES = String(opt('--alias', 'HOST_ALIASES') || '').split(/[\s,]+/).map((a) => a.toLowerCase().replace(/\.$/, '')).filter(Boolean);
// Accepted Host header (against DNS rebinding): loopback + the configured host + aliases.
const HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', urlHost(HOST.toLowerCase()), ...ALIASES]);
// Origins of this very page (for writes).
const SELF_ORIGINS = new Set([...HOSTS].map((h) => `http://${h}:${PORT}`));
const FRAME = String(opt('--allow-frame', 'FRAME_ANCESTORS') || '').split(/[\s,]+/).filter(Boolean);
for (const f of FRAME) {
  if (!/^https?:\/\/[A-Za-z0-9.\-\[\]:]+$/.test(f)) { console.error(tr(`--allow-frame expects an origin like http://100.x.y.z:4040 (no path), got: ${f}`, `--allow-frame espera uma origem como http://100.x.y.z:4040 (sem caminho), veio: ${f}`)); process.exit(2); }
}

// ---------- access key (only off loopback) ----------
const KEY_FILE = path.join(HOME_DIR, 'access-key');
const COOKIE = `iw_key_${PORT}`; // cookies are not scoped by port: one name per port
let KEY = null;
if (NEED_KEY) {
  fs.mkdirSync(HOME_DIR, { recursive: true, mode: 0o700 });
  try {
    KEY = fs.readFileSync(KEY_FILE, 'utf8').trim();
    if ((fs.statSync(KEY_FILE).mode & 0o077) !== 0) fs.chmodSync(KEY_FILE, 0o600);
  } catch {}
  if (!KEY || KEY.length < 24) {
    KEY = crypto.randomBytes(24).toString('base64url');
    fs.writeFileSync(KEY_FILE, KEY + '\n', { mode: 0o600 });
    fs.chmodSync(KEY_FILE, 0o600);
  }
}
const digest = (s) => crypto.createHash('sha256').update(String(s)).digest();
const keyOk = (got) => !!got && crypto.timingSafeEqual(digest(got), digest(KEY)); // constant time, any length
function cookieKey(req) {
  for (const c of String(req.headers.cookie || '').split(/;\s*/)) if (c.startsWith(COOKIE + '=')) { try { return decodeURIComponent(c.slice(COOKIE.length + 1)); } catch { return ''; } }
  return '';
}
// The key may come in the URL (?k=, used by an embedding iframe and needed by EventSource), in a
// header (the page's fetches) or in the cookie (direct visit). It is never written to a log.
function authorized(req, url) {
  if (!NEED_KEY) return { ok: true };
  const q = url.searchParams.get('k');
  if (q && keyOk(q)) return { ok: true, viaQuery: true };
  if (keyOk(String(req.headers['x-inkwatch-key'] || ''))) return { ok: true };
  if (keyOk(cookieKey(req))) return { ok: true };
  return { ok: false };
}
// Random token per run: embedded in the page and required on every write (CSRF protection).
const TOKEN = crypto.randomBytes(24).toString('hex');
const MAX_BACKLOG = 20 * 1024 * 1024; // on connect, send at most the last 20 MB of the log

// ---------- known sessions ----------
// Folder of each one (for /diff and /file) + a lean summary for /api/insights (lib/insights.mjs).
// The root is the project folder (CLAUDE_PROJECT_DIR); without it, the first cwd seen.
const sessions = new Map(); // sid -> summary
const MAX_SESSIONS = 500;
function learn(line) {
  try {
    const e = JSON.parse(line);
    if (!e.sid || typeof e.sid !== 'string') return;
    let s = sessions.get(e.sid);
    if (!s) {
      s = newSummary();
      sessions.set(e.sid, s);
      if (sessions.size > MAX_SESSIONS) sessions.delete(sessions.keys().next().value); // oldest go first
    }
    learnEvent(s, e);
    asks.learn(e);
  } catch {}
}

// ---------- permission requests answered on the board (--answer) ----------
// The hook finds the server through <folder of the log>/answer.json { url, secret }, written here
// and removed on exit. Without the file the hook never waits and never answers.
const isLocalAddr = (a) => /^(::ffff:)?127\./.test(a || '') || a === '::1';
const localClient = (req) => isLocalAddr(req.socket.remoteAddress) && isLoopback((req.headers.host || '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '').toLowerCase());
const asks = new Asks({ onChange: () => pushAsks() });
const ASK_FILE = path.join(path.dirname(LOG), 'answer.json');
const ASK_SECRET = crypto.randomBytes(24).toString('hex');
const asksData = (res) => JSON.stringify({ on: ANSWER, can: ANSWER && !!res.iwLocal, list: asks.list() });
function pushAsks() { for (const res of clients) res.write(`event: asks\ndata: ${asksData(res)}\n\n`); }
function dropAskFile() {
  try { if (JSON.parse(fs.readFileSync(ASK_FILE, 'utf8')).secret === ASK_SECRET) fs.unlinkSync(ASK_FILE); } catch {}
}
async function handleAsk(req, res) {
  const got = String(req.headers['x-inkwatch-ask'] || '');
  if (!ANSWER || got.length !== ASK_SECRET.length || !crypto.timingSafeEqual(Buffer.from(got), Buffer.from(ASK_SECRET))) return send(res, 403, E('ask.forbidden', 'not allowed'));
  let e;
  try { e = JSON.parse(await readBody(req, 64 * 1024)); } catch { return send(res, 400, E('json.invalid', 'invalid JSON')); }
  // nobody on this machine has the board open: do not hold the agent, the terminal prompt answers
  if (![...clients].some((c) => c.iwLocal)) return send(res, 200, { behavior: null });
  const a = asks.open(e);
  res.on('close', () => { if (a.id && !res.writableEnded) asks.close(a.id, null); });
  const behavior = await a.done;
  if (!res.destroyed) send(res, 200, { behavior });
}
const whyCache = new WhyCache();
const contextCache = new ContextCache();
const PLAN_IGNORE = [path.join(CLAUDE_HOME, 'plans') + path.sep]; // the plan file itself is not "outside the plan"

// ---------- log tail ----------
const clients = new Set();
let offset = 0;
let partial = '';
let ino = null;

function readNew() {
  let st;
  try { st = fs.statSync(LOG); } catch { return; }
  if (ino !== null && (st.ino !== ino || st.size < offset)) {
    // log deleted/truncated: start over and tell the page
    offset = 0; partial = ''; sessions.clear();
    broadcast('reset', '{}');
  }
  ino = st.ino;
  if (st.size <= offset) return;
  const fd = fs.openSync(LOG, 'r');
  try {
    const len = st.size - offset;
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, offset);
    offset = st.size;
    const text = partial + buf.toString('utf8');
    const lines = text.split('\n');
    partial = lines.pop();
    for (const l of lines) {
      if (!l.trim()) continue;
      learn(l);
      broadcast('ev', l);
    }
  } finally { fs.closeSync(fd); }
}

function broadcast(type, data) {
  for (const res of clients) res.write(`event: ${type}\ndata: ${data}\n\n`);
}

function backlog() {
  try {
    const st = fs.statSync(LOG);
    const end = Math.min(st.size, offset);
    const start = Math.max(0, end - MAX_BACKLOG);
    const fd = fs.openSync(LOG, 'r');
    const buf = Buffer.alloc(end - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    fs.closeSync(fd);
    let lines = buf.toString('utf8').split('\n');
    if (start > 0) lines.shift(); // first line cut in half
    return lines.filter((l) => l.trim());
  } catch { return []; }
}

// Start the offset at the end of the current file and learn the existing sessions.
try {
  const st = fs.statSync(LOG);
  ino = st.ino; offset = st.size;
  for (const l of backlog()) learn(l);
} catch {}
setInterval(readNew, 400).unref();

// ---------- git diff ----------
function run(cmd, args, cwd) {
  return new Promise((resolve) => {
    execFile(cmd, args, { cwd, timeout: 5000, maxBuffer: 4 * 1024 * 1024, env: { ...process.env, GIT_PAGER: 'cat', GIT_OPTIONAL_LOCKS: '0' } },
      (err, stdout, stderr) => resolve({ code: err ? (typeof err.code === 'number' ? err.code : -1) : 0, killed: !!(err && err.killed), stdout, stderr }));
  });
}

function realish(p) {
  try { return fs.realpathSync(p); } catch {
    // deleted file: resolve the parent folder
    try { return path.join(fs.realpathSync(path.dirname(p)), path.basename(p)); } catch { return path.resolve(p); }
  }
}

// Body for an error the page can translate: English text + stable code.
const E = (code, error, params) => ({ error, code, ...(params ? { params } : {}) });
const M = (kind, code, message, extra = {}) => ({ kind, code, message, ...extra });
const UNKNOWN_SESSION = { status: 404, body: E('session.unknown', 'Unknown session.') };

async function diff(sid, file) {
  const s = sessions.get(sid);
  if (!s || !s.root) return UNKNOWN_SESSION;
  const root = realish(s.root);
  const abs = realish(path.resolve(root, file));
  const rel = path.relative(root, abs);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    return { status: 403, body: E('diff.outside', 'File outside the session folder: diff refused.') };
  }
  const inRepo = await run('git', ['rev-parse', '--is-inside-work-tree'], root);
  if (inRepo.code !== 0) return { status: 200, body: M('nogit', 'diff.nogit', 'The session folder is not a git repository.', { diff: '' }) };

  const base = ['-c', 'core.quotepath=off', 'diff', '--no-color', '--no-ext-diff'];
  // Everything changed since the last commit (staged + unstaged); without HEAD (new repo), only the working tree.
  let r = await run('git', [...base, 'HEAD', '--', rel], root);
  if (r.code !== 0) r = await run('git', [...base, '--', rel], root);
  if (r.killed) return { status: 504, body: E('diff.timeout', 'git diff took too long.') };
  if (r.stdout.trim()) return { status: 200, body: { kind: 'tracked', diff: r.stdout } };

  const tracked = await run('git', ['ls-files', '--error-unmatch', '--', rel], root);
  if (tracked.code !== 0) {
    if (!fs.existsSync(abs)) return { status: 200, body: M('missing', 'file.missing', 'The file no longer exists.', { diff: '' }) };
    // new, untracked file: diff against /dev/null (exit code 1 is normal)
    const n = await run('git', [...base, '--no-index', '--', '/dev/null', rel], root);
    if (n.killed) return { status: 504, body: E('diff.timeout', 'git diff took too long.') };
    return { status: 200, body: { kind: 'untracked', diff: n.stdout } };
  }
  return { status: 200, body: M('clean', 'diff.clean', 'No changes since the last commit.', { diff: '' }) };
}

// ---------- file content (read-only) ----------
const MAX_FILE = 300 * 1024;
function readFile(sid, file) {
  const s = sessions.get(sid);
  if (!s || !s.root) return UNKNOWN_SESSION;
  const root = realish(s.root);
  const abs = realish(path.resolve(root, file)); // resolves symlinks: a link pointing outside fails the test below
  const rel = path.relative(root, abs);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    return { status: 403, body: E('file.outside', 'File outside the session folder: read refused.') };
  }
  let st;
  try { st = fs.statSync(abs); } catch { return { status: 200, body: M('missing', 'file.missing', 'The file no longer exists.') }; }
  if (!st.isFile()) return { status: 200, body: M('notfile', 'file.notfile', 'This is not a regular file.') };
  const fd = fs.openSync(abs, 'r');
  let buf;
  try {
    buf = Buffer.alloc(Math.min(st.size, MAX_FILE));
    fs.readSync(fd, buf, 0, buf.length, 0);
  } finally { fs.closeSync(fd); }
  const truncated = st.size > MAX_FILE;
  const meta = { size: st.size, mtime: st.mtime.toISOString() };
  if (buf.subarray(0, 8192).includes(0)) return { status: 200, body: M('binary', 'file.binary', 'Binary file (image, PDF, compiled…): cannot be shown as text.', meta) };
  let content;
  try {
    // cut at the limit: back up to the last newline so no character is split
    const slice = truncated ? buf.subarray(0, Math.max(0, buf.lastIndexOf(10) + 1)) : buf;
    content = new TextDecoder('utf-8', { fatal: true }).decode(slice);
  } catch {
    return { status: 200, body: M('binary', 'file.notutf8', 'The file is not UTF-8 text: cannot be shown.', meta) };
  }
  return { status: 200, body: { kind: 'text', content, truncated, ...meta } };
}

// ---------- HTTP ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8' };
// Referrer-Policy no-referrer also keeps the key (?k=) from leaking in the Referer.
const SEC = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors "
    + (FRAME.length ? FRAME.join(' ') : "'none'"),
  ...(FRAME.length ? {} : { 'X-Frame-Options': 'DENY' }),
};
const escHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function deniedPage(req) {
  const pt = /^pt\b/i.test(String(req.headers['accept-language'] || ''));
  const n = escHtml(NAME);
  const [title, h1, p] = pt
    ? [`${n}: chave`, `${n}: chave de acesso ausente ou errada`, `Este painel está aberto para a rede (Tailscale) e só responde com a chave. Use a URL completa que o servidor imprimiu ao subir (termina em <code>?k=…</code>), ou veja a chave em <code>~/.inkwatch/access-key</code> na máquina do servidor.`]
    : [`${n}: access key`, `${n}: access key missing or wrong`, `This dashboard is open to the network (Tailscale) and only answers with the key. Use the full URL the server printed on startup (it ends in <code>?k=…</code>), or read the key from <code>~/.inkwatch/access-key</code> on the server machine.`];
  return `<!doctype html><html lang="${pt ? 'pt-BR' : 'en'}"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>
<body style="font:16px/1.5 system-ui,sans-serif;max-width:34em;margin:12vh auto;padding:0 16px;color:#3b2f25;background:#f7f1e3">
<h1 style="font-size:22px">${h1}</h1><p>${p}</p></body></html>`;
}

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', ...SEC });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
const fail500 = (res, e) => send(res, 500, E('server.error', String(e.message || e)));
const refusal = (e) => E(e.code || 'server.error', e.message, e.params);

const server = http.createServer(async (req, res) => {
  // Against DNS rebinding: only the configured Host (and loopback) is accepted.
  const host = (req.headers.host || '').replace(/:\d+$/, '').toLowerCase().replace(/\.$/, '');
  if (!WILDCARD && !HOSTS.has(host)) return send(res, 403, E('host.forbidden', 'host not allowed'));
  const url = new URL(req.url, 'http://inkwatch.local');
  // the hook has no access key: it proves itself with the secret from answer.json instead
  if (req.method === 'POST' && url.pathname === '/api/ask') return handleAsk(req, res);
  const auth = authorized(req, url);
  if (!auth.ok) {
    const wantsPage = req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html');
    return wantsPage ? send(res, 401, deniedPage(req), 'text/html; charset=utf-8') : send(res, 401, E('key.missing', 'access key missing or wrong'));
  }
  if (req.method === 'POST') return handleWrite(req, res, url);
  if (req.method !== 'GET') return send(res, 405, E('method.notallowed', 'method not allowed'));

  if (url.pathname === '/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive', ...SEC });
    readNew(); // everything up to `offset` goes in the backlog; the rest arrives through the tail, no duplicates
    res.iwLocal = localClient(req);
    res.write(`event: hello\ndata: ${JSON.stringify({ log: LOG })}\n\n`);
    for (const l of backlog()) res.write(`event: ev\ndata: ${l}\n\n`);
    res.write(`event: asks\ndata: ${asksData(res)}\n\n`);
    res.write('event: ready\ndata: {}\n\n');
    clients.add(res);
    const ping = setInterval(() => res.write(': ping\n\n'), 15000);
    req.on('close', () => { clearInterval(ping); clients.delete(res); });
    return;
  }
  if (url.pathname === '/diff' || url.pathname === '/file') {
    const sid = url.searchParams.get('session') || '';
    const file = url.searchParams.get('file') || '';
    if (!sid || !file) return send(res, 400, E('params.missing', 'missing session or file'));
    try {
      const r = url.pathname === '/diff' ? await diff(sid, file) : readFile(sid, file);
      return send(res, r.status, r.body);
    } catch (e) { return fail500(res, e); }
  }
  if (url.pathname === '/api/setup') {
    const s = sessions.get(url.searchParams.get('session') || '');
    try { return send(res, 200, scan(s && s.root)); } catch (e) { return fail500(res, e); }
  }
  if (url.pathname === '/api/insights') {
    const sid = url.searchParams.get('session') || '';
    const s = sessions.get(sid);
    if (!s) return send(res, UNKNOWN_SESSION.status, UNKNOWN_SESSION.body);
    try { return send(res, 200, computeInsights(s, { claudeHome: CLAUDE_HOME, sid, whyCache, withWhy: url.searchParams.get('why') === '1', planIgnore: PLAN_IGNORE })); }
    catch (e) { return fail500(res, e); }
  }
  if (url.pathname === '/api/context') {
    const sid = url.searchParams.get('session') || '';
    const s = sessions.get(sid);
    if (!s) return send(res, UNKNOWN_SESSION.status, UNKNOWN_SESSION.body);
    try {
      const file = transcriptFor(s, sid, CLAUDE_HOME);
      if (!file) return send(res, 200, { status: 'no-transcript' });
      return send(res, 200, { status: 'ok', ...sessionContext(file, { claudeHome: CLAUDE_HOME, cache: contextCache, window: CONTEXT_WINDOW || undefined }) });
    } catch (e) { return fail500(res, e); }
  }
  if (url.pathname === '/api/agents') {
    const sid = url.searchParams.get('session') || '';
    const s = sessions.get(sid);
    if (!s) return send(res, UNKNOWN_SESSION.status, UNKNOWN_SESSION.body);
    try {
      const file = transcriptFor(s, sid, CLAUDE_HOME);
      if (!file) return send(res, 200, { status: 'no-transcript', agents: [] });
      return send(res, 200, { status: 'ok', agents: sessionAgents(file, { claudeHome: CLAUDE_HOME, cache: contextCache }) });
    } catch (e) { return fail500(res, e); }
  }
  if (url.pathname === '/api/map') {
    const s = sessions.get(url.searchParams.get('session') || '');
    if (!s) return send(res, UNKNOWN_SESSION.status, UNKNOWN_SESSION.body);
    try { return send(res, 200, mapForSession(s)); } catch (e) { return fail500(res, e); }
  }
  if (url.pathname === '/api/map/agents') {
    const s = sessions.get(url.searchParams.get('session') || '');
    if (!s) return send(res, UNKNOWN_SESSION.status, UNKNOWN_SESSION.body);
    try { const r = readAgentsDoc(s, url.searchParams.get('id') || ''); return send(res, r.status, r.body); }
    catch (e) { return fail500(res, e); }
  }
  if (url.pathname === '/api/skill') {
    const s = sessions.get(url.searchParams.get('session') || '');
    try { return send(res, 200, readSkill(s && s.root, url.searchParams.get('id'))); }
    catch (e) { return send(res, e instanceof Refused ? e.status : 500, refusal(e)); }
  }
  // static files from public/
  const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).replace(/^\/+/, '');
  const abs = path.resolve(PUBLIC, rel);
  if (!abs.startsWith(PUBLIC + path.sep)) return send(res, 404, E('notfound', 'not found'));
  fs.readFile(abs, (err, data) => {
    if (err) return send(res, 404, E('notfound', 'not found'));
    const headers = {};
    if (rel === 'index.html') {
      data = data.toString('utf8').replace('__INKWATCH_TOKEN__', TOKEN).replaceAll('__AW_NAME__', escHtml(NAME));
      if (NEED_KEY) {
        // Inside an iframe (another site's context) the cookie is not sent: fonts carry the key in the URL.
        data = data.replace(/url\((fonts\/[^)?]+)\)/g, (_, f) => `url(${f}?k=${encodeURIComponent(KEY)})`);
        if (auth.viaQuery) headers['Set-Cookie'] = `${COOKIE}=${encodeURIComponent(KEY)}; Path=/; Max-Age=${30 * 86400}; HttpOnly; SameSite=Lax`;
      }
    }
    const type = TYPES[path.extname(abs)] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': rel.startsWith('fonts/') ? 'max-age=86400' : 'no-store', ...headers, ...SEC });
    res.end(data);
  });
});

// ---------- writes (Setup, map): token + Origin + JSON, or refused ----------
function readBody(req, max = 300 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > max) { reject(new Refused('body too large', 413, 'body.toolarge')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function handleWrite(req, res, url) {
  // 1) Origin, when present, must be this very page
  const origin = req.headers.origin;
  if (origin && !SELF_ORIGINS.has(origin.toLowerCase())) return send(res, 403, E('origin.forbidden', 'origin not allowed'));
  // 2) page token (another site cannot read the page to learn the token)
  const got = String(req.headers['x-inkwatch-token'] || '');
  const ok = got.length === TOKEN.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(TOKEN));
  if (!ok) return send(res, 403, E('token.invalid', 'token missing or invalid'));
  // 3) JSON only (forces a CORS preflight on any cross-site attempt, and we answer no CORS)
  if (!/^application\/json\b/.test(req.headers['content-type'] || '')) return send(res, 415, E('json.required', 'use application/json'));
  try {
    const body = JSON.parse(await readBody(req) || '{}');
    if (url.pathname === '/api/ask/answer') {
      if (!ANSWER) return send(res, 403, E('ask.off', 'Answering from the board is off: start the server with --answer.'));
      if (!localClient(req)) return send(res, 403, E('ask.localonly', 'Only a browser on the same machine, at 127.0.0.1, can answer.'));
      if (body.behavior !== 'allow' && body.behavior !== 'deny') return send(res, 400, E('ask.badanswer', 'The answer must be allow or deny.'));
      if (!asks.answer(body.id, body.behavior)) return send(res, 404, E('ask.gone', 'This request was already answered or is gone.'));
      return send(res, 200, { ok: true });
    }
    const s = sessions.get(body.session || '');
    const root = s && s.root;
    if (!root) return send(res, UNKNOWN_SESSION.status, UNKNOWN_SESSION.body);
    if (url.pathname === '/api/skill/save') return send(res, 200, saveSkill(root, body.id, body.content));
    if (url.pathname === '/api/skill/new') return send(res, 200, createSkill(root, body.name, body.content));
    if (url.pathname === '/api/memory/new') return send(res, 200, createMemory(root, body.file, body.content));
    if (url.pathname === '/api/map/new') return send(res, 200, createMap(root, body.content));
    return send(res, 404, E('notfound', 'not found'));
  } catch (e) {
    if (e instanceof SyntaxError) return send(res, 400, E('json.invalid', 'invalid JSON'));
    return send(res, e instanceof Refused || e instanceof MapRefused ? e.status : 500, refusal(e));
  }
}

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') console.error(tr(`Port ${PORT} is already in use. Use --port <other> (or INKWATCH_PORT=<other>).`, `A porta ${PORT} já está em uso. Use --port outra (ou INKWATCH_PORT=outra).`));
  else if (e.code === 'EADDRNOTAVAIL' || e.code === 'ENOTFOUND') console.error(tr(`Cannot listen on ${HOST}: that address is not on this machine (is Tailscale up? check with: tailscale ip -4).`, `Não dá para escutar em ${HOST}: esse endereço não é desta máquina (o Tailscale está ligado? confira com: tailscale ip -4).`));
  else console.error(e.message);
  process.exit(1);
});
server.listen(PORT, WILDCARD ? undefined : HOST, () => {
  const base = `http://${urlHost(WILDCARD ? '127.0.0.1' : HOST)}:${PORT}`;
  console.log(tr(`${NAME} at ${base}`, `${NAME} em ${base}`));
  if (NEED_KEY) {
    console.log(tr(`access requires the key (${KEY_FILE}). Ready-made URL for a browser or an embedding page:`, `acesso exige chave (${KEY_FILE}). URL pronta para o navegador ou para a página que embute:`));
    console.log(`  ${base}/?k=${KEY}`);
    for (const a of ALIASES) console.log(`  http://${a}:${PORT}/?k=${KEY}`);
  }
  if (ANSWER) {
    try {
      fs.mkdirSync(path.dirname(ASK_FILE), { recursive: true, mode: 0o700 });
      fs.writeFileSync(ASK_FILE, JSON.stringify({ url: `http://${urlHost(WILDCARD ? '127.0.0.1' : HOST)}:${PORT}`, secret: ASK_SECRET, pid: process.pid }) + '\n', { mode: 0o600 });
      fs.chmodSync(ASK_FILE, 0o600);
      console.log(tr(`answering permission requests from the board is ON (only from a browser on this machine, at 127.0.0.1)`, `responder pedidos de permissão pelo quadro está LIGADO (só de um navegador nesta máquina, em 127.0.0.1)`));
    } catch (e) { console.error(tr(`could not write ${ASK_FILE}: ${e.message}`, `não deu para escrever ${ASK_FILE}: ${e.message}`)); }
  }
  if (FRAME.length) console.log(tr(`may be embedded in an iframe by: ${FRAME.join(' ')}`, `pode ser embutido em iframe por: ${FRAME.join(' ')}`));
  // Tests wait for the "log:" line, whatever the language.
  console.log(`log: ${LOG}${fs.existsSync(LOG) ? '' : tr(' (does not exist yet: it appears when the first hook runs)', ' (ainda não existe: aparece quando o primeiro hook rodar)')}`);
});

process.on('exit', dropAskFile);
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => process.exit(0));

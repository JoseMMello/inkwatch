// Test of remote mode (access key, Host header, iframe) and of the file viewer. Does not touch your real
// ~/.inkwatch: builds a synthetic project and log in a temp folder.
//   node test/remote.mjs [chromium|webkit] [screenshot-folder]
// Listens on this machine's Tailscale IP if there is one (`tailscale ip -4`); otherwise on 127.0.0.1 with
// --require-key (same code path: the key becomes required).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { playwright, launchOpts } from './fixture.mjs';

const pw = await playwright();
const ENGINE = process.argv[2] || 'chromium';
const OUT = process.argv[3] || '';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.join(HERE, '..', 'server.mjs');

let fails = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${msg}`); if (!cond) fails++; };

// ---------- fixture ----------
const T = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'iw-remote-')));
const HOME = path.join(T, 'home');
const P = path.join(T, 'proj');
fs.mkdirSync(HOME, { mode: 0o700 }); fs.mkdirSync(P);
const git = (...a) => execFileSync('git', a, { cwd: P, stdio: 'ignore' });
git('init', '-q', '-b', 'main');
git('config', 'user.email', 't@example.com'); git('config', 'user.name', 't'); git('config', 'commit.gpgsign', 'false');
fs.writeFileSync(path.join(P, 'notes.md'), [
  '# Project notes', '', 'Text with `inline code` and **bold** and a [link](https://example.com).', '',
  '- item one', '- item two', '', '1. first', '2. second', '', '```js', 'const x = "<b>not rendered</b>";', '```', '',
  '<script>window.__pwned = 1</script>', '<img src=x onerror="window.__pwned=2">', '',
].join('\n'));
fs.writeFileSync(path.join(P, 'big.txt'), Array.from({ length: 120 }, (_, i) => `line ${i + 1}`).join('\n') + '\n');
fs.writeFileSync(path.join(P, 'app.js'), 'export const a = 1;\n');
git('add', '.'); git('commit', '-q', '-m', 'init');
fs.writeFileSync(path.join(P, 'app.js'), 'export const a = 1;\nexport const b = 2;\n');
fs.writeFileSync(path.join(P, 'image.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0x0d, 1, 2, 3]));
fs.writeFileSync(path.join(P, 'huge.log'), 'x'.repeat(1023) + '\n'.repeat(1) + 'y\n'.repeat(200 * 1024));
fs.writeFileSync(path.join(T, 'secret.txt'), 'SECRET-OUTSIDE-THE-PROJECT\n');
fs.symlinkSync(path.join(T, 'secret.txt'), path.join(P, 'link-outside.txt'));

const SID = 'remote-sess-0001';
const t0 = Date.now() - 5 * 60 * 1000;
let n = 0;
const ev = (o) => JSON.stringify({ ts: new Date(t0 + (n++) * 1000).toISOString(), sid: SID, cwd: P, proj: P, ...o });
const tool = (name, file, extra = {}) => {
  const tid = 'toolu_' + name + n;
  return [ev({ ev: 'PreToolUse', tool: name, tid, file, ...extra }), ev({ ev: 'PostToolUse', tool: name, tid, file, ok: true, ...extra })];
};
fs.writeFileSync(path.join(HOME, 'events.jsonl'), [
  ev({ ev: 'SessionStart', source: 'startup', model: 'claude-test', host: 'test-laptop', entry: 'cli', branch: 'main' }),
  ev({ ev: 'UserPromptSubmit', prompt: 'read the notes', mode: 'default', host: 'test-laptop', entry: 'cli', branch: 'main' }),
  ...tool('Read', path.join(P, 'notes.md')),
  ...tool('Read', path.join(P, 'big.txt'), { range: { offset: 40, limit: 10 } }),
  ...tool('Read', path.join(P, 'image.png')),
  ...tool('Read', path.join(P, 'huge.log')),
  ...tool('Read', path.join(P, 'app.js')),
  ...tool('Edit', path.join(P, 'app.js')),
].join('\n') + '\n');

// ---------- servidores ----------
let HOST = '127.0.0.1', viaTailscale = false;
try {
  const ip = execFileSync('tailscale', ['ip', '-4'], { encoding: 'utf8', timeout: 3000 }).trim().split('\n')[0];
  if (/^100\./.test(ip)) { HOST = ip; viaTailscale = true; }
} catch {}
const PORT = 4791, PARENT_PORT = 4792, LOOP_PORT = 4793;
const ALIAS = 'inkwatch-test.example.internal';
const PARENT = `http://127.0.0.1:${PARENT_PORT}`;
const procs = [];
function start(args, env = {}) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [SERVER, ...args], { env: { ...process.env, INKWATCH_HOME: HOME, INKWATCH_LOG: '', AGENT_WATCH_LOG: '', AGENT_WATCH_HOME: '', INKWATCH_LANG: 'en', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    procs.push(p);
    let out = '';
    const done = () => resolve({ p, out });
    p.stdout.on('data', (d) => { out += d; if (/^log: /m.test(out)) done(); });
    p.stderr.on('data', (d) => { out += d; });
    p.on('exit', (code) => resolve({ p, out, code }));
  });
}
const remoteArgs = ['--host', HOST, '--port', String(PORT), '--allow-frame', PARENT, '--alias', ALIAS, ...(viaTailscale ? [] : ['--require-key'])];
const remote = await start(remoteArgs);
const KEY = fs.readFileSync(path.join(HOME, 'access-key'), 'utf8').trim();
const BASE = `http://${HOST}:${PORT}`;
console.log(`(listening on ${BASE}${viaTailscale ? ', Tailscale IP' : ', loopback with --require-key'}; ${ENGINE})`);
ok((fs.statSync(path.join(HOME, 'access-key')).mode & 0o777) === 0o600, 'access-key created with mode 0600');
ok(remote.out.includes(`${BASE}/?k=${KEY}`), 'server prints the ready URL with ?k=');
ok(remote.out.includes(`http://${ALIAS}:${PORT}/?k=${KEY}`), 'also prints the URL with the alias name (--alias)');

// fake dashboard page, on another origin, that embeds the panel in an iframe
const parent = http.createServer((req, res) => {
  const src = new URL(req.url, PARENT).searchParams.get('src') || '';
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html><title>parent</title><body style="margin:0"><iframe id="aw" src="${src.replace(/"/g, '&quot;')}" style="width:100vw;height:100vh;border:0"></iframe></body>`);
}).listen(PARENT_PORT, '127.0.0.1');

function req(pathname, { headers = {}, method = 'GET', body, host } = {}) {
  return new Promise((resolve) => {
    const r = http.request({ host: HOST, port: PORT, path: pathname, method, headers: { ...(host ? { Host: host } : {}), ...headers } }, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; if (res.headers['content-type']?.startsWith('text/event-stream') && /event: ready/.test(data)) { r.destroy(); resolve({ status: res.statusCode, headers: res.headers, body: data }); } });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: data }));
    });
    r.on('error', (e) => resolve({ status: 0, body: String(e) }));
    r.end(body);
  });
}
const q = (p, k = KEY) => p + (p.includes('?') ? '&' : '?') + 'k=' + encodeURIComponent(k);

try {
  // ---------- HTTP: chave em tudo ----------
  const fileQ = `/file?session=${SID}&file=${encodeURIComponent(path.join(P, 'notes.md'))}`;
  const endpoints = ['/', '/events', `/diff?session=${SID}&file=app.js`, fileQ, `/api/setup?session=${SID}`, `/api/skill?session=${SID}&id=u/x`, `/api/insights?session=${SID}&why=1`, `/api/map?session=${SID}`, `/api/map/agents?session=${SID}&id=x`, '/fonts/PatrickHand-latin.woff2'];
  for (const e of endpoints) {
    const r = await req(e);
    ok(r.status === 401, `no key: ${e.split('?')[0]} → ${r.status}`);
    ok(!/notes\.md|Project notes|remote-sess/.test(r.body), `no key: ${e.split('?')[0]} leaks no data`);
  }
  const w = await req('/api/skill/new', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ session: SID, name: 'x', content: '---\nname: x\n---\n' }) });
  ok(w.status === 401, `no key: write → ${w.status}`);
  const wm = await req('/api/map/new', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ session: SID, content: '{}' }) });
  ok(wm.status === 401, `no key: create system-map.json → ${wm.status}`);
  ok((await req(q('/', 'wrong-key'))).status === 401, 'wrong key → 401');
  ok((await req(q('/', KEY.slice(0, -1)))).status === 401, 'almost-right key (one character short) → 401');
  const page = await req(q('/'));
  ok(page.status === 200 && page.body.includes('<meta name="iw-name" content="inkwatch">'), 'with ?k= the page opens (200)');
  const sc = String(page.headers['set-cookie'] || '');
  ok(/HttpOnly/i.test(sc) && /SameSite=Lax/i.test(sc) && sc.startsWith(`iw_key_${PORT}=`), `first visit sets an HttpOnly SameSite=Lax cookie (${sc.split(';')[0].replace(KEY, '…')})`);
  ok(page.headers['content-security-policy'].includes(`frame-ancestors ${PARENT}`) && !page.headers['x-frame-options'], '--allow-frame: CSP frame-ancestors with only the given origin, no X-Frame-Options');
  ok(page.body.includes(`fonts/PatrickHand-latin.woff2?k=`), 'fonts carry the key in the URL (iframe without cookie)');
  ok((await req(`/api/setup?session=${SID}`, { headers: { 'X-Inkwatch-Key': KEY } })).status === 200, 'key in the X-Inkwatch-Key header works');
  ok((await req(`/api/setup?session=${SID}`, { headers: { Cookie: `iw_key_${PORT}=${encodeURIComponent(KEY)}` } })).status === 200, 'key in the cookie works');
  const sse = await req(q('/events'));
  ok(sse.status === 200 && /event: hello/.test(sse.body) && sse.body.includes(SID) && /event: ready/.test(sse.body), 'SSE with ?k= sends the log and ready');
  ok((await req(q(`/diff?session=${SID}&file=app.js`))).status === 200, 'diff with key → 200');
  ok((await req(q(`/api/insights?session=${SID}&why=1`))).status === 200, 'insights with key → 200');
  ok((await req(q(`/api/map?session=${SID}`))).status === 200, 'map with key → 200');
  ok((await req(q('/'), { host: `evil.example:${PORT}` })).status === 403, 'unknown Host → 403 (DNS rebinding)');
  ok((await req(q('/'), { host: `${ALIAS}:${PORT}` })).status === 200, 'Host = alias name (--alias) → 200');
  ok((await req(q('/'), { host: `${ALIAS}.:${PORT}` })).status === 200, 'Host with a trailing dot too');

  // /file: protections
  const fj = async (f) => { const r = await req(q(`/file?session=${SID}&file=${encodeURIComponent(f)}`)); let j = {}; try { j = JSON.parse(r.body); } catch {} return { status: r.status, j }; };
  let r = await fj(path.join(P, 'notes.md'));
  ok(r.status === 200 && r.j.kind === 'text' && r.j.content.startsWith('# Project notes') && r.j.size > 0 && !Number.isNaN(Date.parse(r.j.mtime)), '/file returns content + size + mtime');
  r = await fj('/etc/passwd'); ok(r.status === 403, `/file outside the folder: ${r.status}`);
  r = await fj('../secret.txt'); ok(r.status === 403, `/file with ../: ${r.status}`);
  r = await fj(path.join(P, 'link-outside.txt')); ok(r.status === 403 && !JSON.stringify(r.j).includes('SECRET'), `/file through a symlink pointing outside: ${r.status}`);
  r = await fj(path.join(P, 'image.png')); ok(r.status === 200 && r.j.kind === 'binary' && !r.j.content, '/file refuses binary with a message');
  r = await fj(path.join(P, 'huge.log')); ok(r.j.kind === 'text' && r.j.truncated && r.j.content.length <= 300 * 1024, `/file cuts at 300 KB (${r.j.content?.length} chars, truncated)`);

  // ---------- default loopback and refusing 0.0.0.0 ----------
  const loop = await start(['--port', String(LOOP_PORT)]);
  const lr = await new Promise((resolve) => http.get({ host: '127.0.0.1', port: LOOP_PORT, path: '/' }, (res) => { res.resume(); res.on('end', () => resolve(res)); }));
  ok(lr.statusCode === 200, 'loopback (default) still needs no key');
  ok(lr.headers['x-frame-options'] === 'DENY' && /frame-ancestors 'none'/.test(lr.headers['content-security-policy']), "default: X-Frame-Options DENY + frame-ancestors 'none'");
  loop.p.kill();
  const any = await start(['--host', '0.0.0.0', '--port', '4794']);
  ok(any.code === 2 && /tailscale ip -4/.test(any.out), 'refuses --host 0.0.0.0 and suggests the Tailscale IP');

  // ---------- browser: panel inside an iframe from another origin ----------
  const browser = await pw[ENGINE].launch(launchOpts(ENGINE));
  for (const vp of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const tag = `${ENGINE} ${vp.width}px`;
    const ctx = await browser.newContext({ viewport: vp, locale: 'en-US' });
    const p = await ctx.newPage();
    const errors = [];
    p.on('pageerror', (e) => errors.push(String(e)));
    p.on('console', (m) => { if (m.type() === 'error' && !/40[13]/.test(m.text())) errors.push(m.text()); });
    await p.goto(`${PARENT}/?src=${encodeURIComponent(`${BASE}/?k=${KEY}`)}`);
    const fr = p.frameLocator('#aw');
    const frame = () => p.frames().find((f) => f.url().startsWith(BASE));
    await fr.locator('#conn.on').waitFor({ timeout: 8000 });
    ok(true, `${tag}: panel opens in an iframe from another origin and the SSE connects`);
    ok(frame().url().includes('k='), `${tag}: in the iframe the key stays in the URL (no third-party cookie)`);
    // where this session is
    const opt = (await fr.locator(`#session option[value="${SID}"]`).textContent()).trim();
    ok(/^proj · main · today .*\d:\d\d.* · terminal/.test(opt), `${tag}: selector "${opt}"`);
    ok((await fr.locator('#wherePath').textContent()).trim() === P, `${tag}: card shows the full path`);
    const facts = await fr.locator('#whereFacts').textContent();
    ok(/test-laptop/.test(facts) && /main/.test(facts) && /terminal/.test(facts) && /started fresh/.test(facts) && /claude-test/.test(facts), `${tag}: machine, branch, terminal, origin and model`);

    // read notes.md → rendered content
    await fr.locator('#timeline .row.clickable', { hasText: 'notes.md' }).filter({ hasText: 'read' }).first().click();
    await fr.locator('#diffBody .md h1').waitFor({ timeout: 5000 });
    ok((await fr.locator('#panelTitle').textContent()) === 'File' && await fr.locator('#viewTabs').isHidden(), `${tag}: a file only read opens its content, no tabs`);
    ok(await fr.locator('#diffBody .md li').count() === 4 && await fr.locator('#diffBody .md pre code').count() === 1, `${tag}: markdown rendered (lists, code block)`);
    ok(await fr.locator('#diffBody .md code', { hasText: 'inline code' }).count() === 1 && await fr.locator('#diffBody .md a').count() === 0, `${tag}: inline code; links become text`);
    ok(await frame().evaluate(() => !window.__pwned && !document.querySelector('#diffBody script, #diffBody img')), `${tag}: markdown HTML is escaped (no <script>/<img>)`);
    await fr.locator('#mdTabs [data-md="text"]').click();
    await fr.locator('#diffBody .src .sl').first().waitFor();
    ok(await fr.locator('#diffBody .src .sl').count() === 16, `${tag}: "text" shows numbered lines`);

    // read big.txt lines 40–49 → highlight
    await fr.locator('#timeline .row.clickable', { hasText: 'big.txt' }).first().click();
    await fr.locator('#diffBody .sl.hl').first().waitFor({ timeout: 5000 });
    const hl = await fr.locator('#diffBody .sl.hl .n').allTextContents();
    ok(hl.length === 10 && hl[0] === '40' && hl[9] === '49', `${tag}: range read (offset 40, limit 10) highlighted: ${hl[0]}–${hl[hl.length - 1]}`);
    ok(/40–49/.test(await fr.locator('#rangeBadge').textContent()), `${tag}: badge "read lines 40–49"`);
    const visible = await frame().evaluate(() => { const el = document.querySelector('#diffBody .sl.hl'); const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; });
    ok(visible, `${tag}: scrolled to the range read`);

    // app.js read and edited → tabs
    await fr.locator('#tree .file[data-path$="/app.js"]').click();
    await fr.locator('#diffBody .diff .ln.add').first().waitFor({ timeout: 5000 });
    ok(await fr.locator('#viewTabs').isVisible() && (await fr.locator('#viewTabs [aria-pressed="true"]').textContent()) === 'diff', `${tag}: edited file shows tabs, opens on the diff`);
    await fr.locator('#viewTabs [data-view="content"]').click();
    await fr.locator('#diffBody .src .sl').first().waitFor();
    ok(/export const b = 2/.test(await fr.locator('#diffBody .src').textContent()), `${tag}: "content" tab shows the current file`);
    await fr.locator('#viewTabs [data-view="diff"]').click();
    await fr.locator('#diffBody .diff').waitFor();
    ok(true, `${tag}: back to the diff`);

    // binary
    await fr.locator('#timeline .row.clickable', { hasText: 'image.png' }).first().click();
    await fr.locator('#diffBody .diff-msg', { hasText: 'Binary' }).waitFor({ timeout: 5000 });
    ok(true, `${tag}: binary shows a friendly message`);
    if (OUT && vp.width === 1440) await p.screenshot({ path: path.join(OUT, `remote-${ENGINE}-iframe.png`) });

    // write from Setup inside the iframe (token + Origin = the inkwatch page itself)
    if (vp.width === 1440) {
      const name = `skill-${ENGINE}`;
      await fr.locator('#tabSetup').click();
      await fr.locator('#newSkill').click();
      await fr.locator('#edName').fill(name);
      await fr.locator('#edSave').click();
      const dest = (await fr.locator('#edDest').textContent()).trim();
      ok(dest === path.join(P, '.claude', 'skills', name, 'SKILL.md'), `${tag}: confirmation shows the destination ${dest}`);
      await fr.locator('#edConfirmYes').click();
      await fr.locator('#edMsg.ok').waitFor({ timeout: 5000 });
      ok(fs.existsSync(path.join(P, '.claude', 'skills', name, 'SKILL.md')), `${tag}: creating a skill works inside the iframe (Origin/token ok)`);
      ok((await fr.locator('#edDonePath').textContent()) === dest, `${tag}: "created at" with the path`);
      await fr.locator('#edCancel').click();
      await fr.locator('#tabLive').click();
    }
    const overflow = await frame().evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
    ok(!overflow, `${tag}: no horizontal scroll inside the iframe`);
    ok(await frame().evaluate(() => document.querySelector('#session').getBoundingClientRect().right <= innerWidth + 1), `${tag}: session selector fits the width`);
    ok(errors.length === 0, `${tag}: no console errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
    await ctx.close();
  }

  // direct visit: drops ?k= from the address bar and the cookie keeps access on reload
  {
    const ctx = await browser.newContext({ locale: 'en-US' });
    const p = await ctx.newPage();
    await p.goto(`${BASE}/?k=${KEY}`);
    await p.waitForSelector('#conn.on', { timeout: 8000 });
    ok(!p.url().includes('k='), `${ENGINE}: direct visit removes the key from the address bar`);
    await p.reload();
    await p.waitForSelector('#conn.on', { timeout: 8000 });
    ok(true, `${ENGINE}: reload without ?k= keeps working (cookie)`);
    await ctx.close();
    const ctx2 = await browser.newContext({ locale: 'en-US' });
    const p2 = await ctx2.newPage();
    const resp = await p2.goto(`${BASE}/`);
    ok(resp.status() === 401 && /access key/.test(await p2.textContent('body')), `${ENGINE}: a browser without the key sees the 401 page, no data`);
    await ctx2.close();
    // another origin not in --allow-frame: the browser blocks the iframe
    const ctx3 = await browser.newContext();
    const p3 = await ctx3.newPage();
    const other = http.createServer((q2, s2) => { s2.writeHead(200, { 'Content-Type': 'text/html' }); s2.end(`<iframe id="aw" src="${BASE}/?k=${KEY}"></iframe>`); }).listen(4795, '127.0.0.1');
    await p3.goto('http://127.0.0.1:4795/');
    await p3.waitForTimeout(1500);
    const loaded = await p3.frames().find((f) => f !== p3.mainFrame())?.evaluate(() => !!document.querySelector('#conn')).catch(() => false);
    ok(!loaded, `${ENGINE}: an origin outside --allow-frame cannot embed`);
    other.close();
    await ctx3.close();
  }
  await browser.close();
} finally {
  for (const p of procs) try { p.kill(); } catch {}
  parent.close();
  fs.rmSync(T, { recursive: true, force: true });
}
console.log(fails ? `\n${fails} failure(s)` : '\nall good');
process.exit(fails ? 1 : 0);

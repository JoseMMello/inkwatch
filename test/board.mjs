// Board: the live agent list, the queue of permission requests, and the whole round trip
// hook -> server -> board answer -> hook. No browser: node --test test/board.mjs
// Never touches your real ~/.inkwatch or ~/.claude (everything lives in a temp folder).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ContextCache, sessionAgents, toolWhat, AGENT_QUIET_MS } from '../lib/context.mjs';
import { Asks, askView } from '../lib/asks.mjs';
import { newSummary, learnEvent } from '../lib/insights.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.join(HERE, '..');
const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'iw-board-')));
const line = (o) => JSON.stringify(o) + '\n';
const at = (min) => new Date(Date.UTC(2026, 0, 1, 10, min)).toISOString();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- live agents ----------
test('toolWhat: the description first, else what the call acts on, redacted and on one line', () => {
  assert.equal(toolWhat({ command: 'npm test', description: 'Run the tests' }), 'Run the tests');
  assert.equal(toolWhat({ command: 'curl -H "Authorization: Bearer abcdefgh12345678"\n  example.com' }).includes('abcdefgh12345678'), false);
  assert.equal(toolWhat({ file_path: '/p/a.ts' }), '/p/a.ts');
  assert.equal(toolWhat({ other: 1 }), '');
  assert.equal(toolWhat(null), '');
});

test('sessionAgents: state, start at the handover, tool count and the newest tool call', () => {
  const T = tmp();
  const home = path.join(T, 'claude');
  const proj = path.join(home, 'projects', 'p');
  const f = path.join(proj, 'sess-0001.jsonl');
  const subs = path.join(proj, 'sess-0001', 'subagents');
  fs.mkdirSync(subs, { recursive: true });
  const call = (min, id, type) => line({ type: 'assistant', timestamp: at(min), message: { id: 'm' + id, role: 'assistant', usage: { input_tokens: 1000 }, content: [{ type: 'tool_use', id, name: 'Agent', input: { subagent_type: type, description: `Do ${type}`, prompt: 'go' } }] } });
  fs.writeFileSync(f, call(10, 'toolu_dev', 'squad-dev') + call(20, 'toolu_qa', 'squad-qa') + call(30, 'toolu_rev', 'squad-reviewer'));
  const sub = (o) => line({ isSidechain: true, ...o });
  const say = (min, id, content) => sub({ type: 'assistant', timestamp: at(min), message: { id, model: 'claude-sub', usage: { input_tokens: 5000 }, content } });
  const use = (id, name, input) => ({ type: 'tool_use', id, name, input });
  // dev: finished. Its transcript opens with a line copied from the parent conversation (older).
  fs.writeFileSync(path.join(subs, 'agent-dev1.jsonl'),
    sub({ type: 'user', timestamp: at(1), message: { role: 'user', content: 'copied from the parent' } })
    + say(11, 'd1', [use('t1', 'Read', { file_path: '/p/a.ts' })])
    + say(12, 'd2', [use('t2', 'Bash', { command: 'npm test', description: 'Run the tests' })])
    + say(13, 'd3', [use('hb', 'SubagentHandback', { message: 'done' })]));
  fs.writeFileSync(path.join(subs, 'agent-dev1.meta.json'), JSON.stringify({ agentType: 'squad-dev', description: 'Do squad-dev', toolUseId: 'toolu_dev', finished: true }));
  // qa: not finished, wrote a moment ago
  fs.writeFileSync(path.join(subs, 'agent-qa1.jsonl'), say(21, 'q1', [use('t3', 'Grep', { pattern: 'console\\.log' })]));
  fs.writeFileSync(path.join(subs, 'agent-qa1.meta.json'), JSON.stringify({ agentType: 'squad-qa', description: 'Do squad-qa', toolUseId: 'toolu_qa' }));
  // reviewer: not finished, silent for longer than AGENT_QUIET_MS
  fs.writeFileSync(path.join(subs, 'agent-rev1.jsonl'), say(31, 'r1', [{ type: 'text', text: 'thinking' }]));
  fs.writeFileSync(path.join(subs, 'agent-rev1.meta.json'), JSON.stringify({ agentType: 'squad-reviewer', description: 'Do squad-reviewer', toolUseId: 'toolu_rev' }));

  const now = Date.parse(at(31)) + AGENT_QUIET_MS + 1000;
  const list = sessionAgents(fs.realpathSync(f), { claudeHome: home, cache: new ContextCache(), now: Date.parse(at(22)) });
  assert.deepEqual(list.map((a) => [a.id, a.type, a.state]), [['dev1', 'squad-dev', 'done'], ['qa1', 'squad-qa', 'running'], ['rev1', 'squad-reviewer', 'running']]);
  const [dev, qa] = list;
  assert.equal(dev.start, Date.parse(at(10)), 'starts at the handover, not at the copied line');
  assert.deepEqual([dev.tools, dev.lastTool.tool, dev.lastTool.what], [2, 'Bash', 'Run the tests'], 'the handback is not counted as work');
  assert.deepEqual([qa.tools, qa.lastTool.tool, qa.lastTool.what, qa.model], [1, 'Grep', 'console\\.log', 'claude-sub']);
  const later = sessionAgents(fs.realpathSync(f), { claudeHome: home, cache: new ContextCache(), now });
  assert.deepEqual(later.map((a) => a.state), ['done', 'quiet', 'quiet']);
  assert.ok(!JSON.stringify(list).includes('"prompt"'), 'no prompts or reports in the lean list');
});

// ---------- the queue of permission requests ----------
const REQ = { sid: 'sess-0001', ev: 'PermissionRequest', tool: 'Bash', cmd: 'rm -rf node_modules', desc: 'Remove deps', cwd: '/p', extra: 'not shown' };

test('Asks: holds a request until it is answered; the first answer wins', async () => {
  let changes = 0;
  const asks = new Asks({ onChange: () => changes++ });
  const a = asks.open(REQ);
  assert.deepEqual(asks.list().map((v) => [v.sid, v.tool, v.cmd, v.desc, 'extra' in v]), [['sess-0001', 'Bash', 'rm -rf node_modules', 'Remove deps', false]]);
  assert.equal(asks.answer(a.id, 'maybe'), false, 'only allow or deny');
  assert.equal(asks.answer(a.id, 'deny'), true);
  assert.equal(await a.done, 'deny');
  assert.equal(asks.answer(a.id, 'allow'), false, 'already answered');
  assert.deepEqual(asks.list(), []);
  assert.equal(changes, 2);
});

test('Asks: no decision when it times out, is dropped, or cannot be a yes/no', async () => {
  const asks = new Asks({ wait: 30 });
  assert.equal(await asks.open(REQ).done, null, 'timed out: the terminal prompt decides');
  const b = asks.open(REQ);
  asks.close(b.id, null);
  assert.equal(await b.done, null, 'the hook went away');
  for (const bad of [{ ...REQ, tool: 'AskUserQuestion' }, { ...REQ, tool: 'ExitPlanMode' }, { ...REQ, sid: '' }, null]) {
    const r = asks.open(bad);
    assert.deepEqual([r.id, await r.done], [null, null]);
  }
  assert.deepEqual(asks.list(), []);
});

test('Asks.learn: a request answered in the terminal leaves when its call runs or the turn ends', async () => {
  const asks = new Asks();
  const a = asks.open(REQ);
  const other = asks.open({ ...REQ, cmd: 'npm publish' });
  const sub = asks.open({ ...REQ, agent: { id: 'ag1', type: 'squad-dev' } });
  asks.learn({ sid: 'other-session', ev: 'Stop' });
  asks.learn({ sid: 'sess-0001', ev: 'PostToolUse', tool: 'Bash', cmd: 'ls' });
  assert.equal(asks.list().length, 3, 'another session or another call changes nothing');
  asks.learn({ sid: 'sess-0001', ev: 'PostToolUse', tool: 'Bash', cmd: 'rm -rf node_modules' });
  assert.equal(await a.done, null);
  assert.deepEqual(asks.list().map((v) => v.cmd + (v.agent ? ':' + v.agent.id : '')), ['npm publish', 'rm -rf node_modules:ag1'], 'the same command asked by a subagent is another request');
  asks.learn({ sid: 'sess-0001', ev: 'Stop' });
  assert.deepEqual([await other.done, await sub.done, asks.list().length], [null, null, 0]);
});

test('askView and learnEvent: a subagent launch shows its description; a request is not an action', () => {
  assert.deepEqual(askView({ tool: 'Agent', sub: { desc: 'Review it', type: 'squad-reviewer' } }), { tool: 'Agent', target: 'Review it', desc: 'squad-reviewer' });
  const s = newSummary();
  learnEvent(s, { sid: 's', ev: 'PermissionRequest', tool: 'Bash', cmd: 'ls', cwd: '/p', ts: at(1) });
  learnEvent(s, { sid: 's', ev: 'PermissionRequest', tool: 'ExitPlanMode', plan: '# Plan', cwd: '/p', ts: at(1) });
  assert.deepEqual([s.actions.length, s.plans.length], [0, 0]);
});

// ---------- hook -> server -> answer -> hook ----------
function startServer(home, port, args = []) {
  const child = spawn(process.execPath, [path.join(REPO, 'server.mjs'), '--port', String(port), ...args], { env: { ...process.env, INKWATCH_HOME: home, INKWATCH_LOG: '', INKWATCH_HOST: '', INKWATCH_ANSWER: '', LANG: 'en_US.UTF-8' }, stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((resolve, reject) => {
    let out = '';
    child.stdout.on('data', (c) => { out += c; if (/^log: /m.test(out)) resolve({ child, out, base: `http://127.0.0.1:${port}`, stop: () => new Promise((r) => { child.once('exit', r); child.kill('SIGTERM'); }) }); });
    child.once('exit', (code) => reject(new Error(`server exited (${code}): ${out}`)));
  });
}
function runHook(home, payload) {
  const child = spawn(process.execPath, [path.join(REPO, 'hook.mjs')], { env: { ...process.env, INKWATCH_HOME: home, INKWATCH_LOG: '' }, stdio: ['pipe', 'pipe', 'inherit'] });
  let out = '';
  child.stdout.on('data', (c) => { out += c; });
  child.stdin.end(JSON.stringify(payload));
  return { child, done: new Promise((r) => child.once('exit', (code) => r({ code, out }))) };
}
// A board that is open: an SSE connection that remembers the latest "asks" event.
function openBoard(base) {
  const state = { asks: null, req: null };
  state.req = http.get(base + '/events', (res) => {
    let buf = '';
    res.setEncoding('utf8');
    res.on('data', (c) => {
      buf += c;
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const m = /^event: asks\ndata: (.*)$/m.exec(buf.slice(0, i));
        buf = buf.slice(i + 2);
        if (m) state.asks = JSON.parse(m[1]);
      }
    });
  });
  state.req.on('error', () => {});
  return state;
}
async function until(fn, ms = 4000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = fn(); if (v) return v; await sleep(25); }
  throw new Error('timed out waiting');
}
async function pageToken(base) {
  return /name="iw-token" content="([0-9a-f]+)"/.exec(await (await fetch(base + '/')).text())[1];
}
const answer = (base, token, body, headers = {}) => fetch(base + '/api/ask/answer', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Inkwatch-Token': token, ...headers }, body: JSON.stringify(body) });
const PAYLOAD = { session_id: 'sess-live-0001', cwd: '/tmp', hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'deploy --token s3cr3tvalue99', description: 'Ship it' } };

test('without --answer the hook never waits or answers, and the board cannot answer', async () => {
  const home = tmp();
  const srv = await startServer(home, 4796);
  try {
    assert.equal(fs.existsSync(path.join(home, 'answer.json')), false);
    const board = openBoard(srv.base);
    await until(() => board.asks);
    assert.deepEqual(board.asks, { on: false, can: false, list: [] });
    const r = await runHook(home, PAYLOAD).done;
    assert.deepEqual(r, { code: 0, out: '' });
    const logged = fs.readFileSync(path.join(home, 'events.jsonl'), 'utf8');
    assert.ok(/"ev":"PermissionRequest"/.test(logged) && !logged.includes('s3cr3tvalue99'), 'logged, with the secret redacted');
    const res = await answer(srv.base, await pageToken(srv.base), { id: 'x', behavior: 'allow' });
    assert.deepEqual([res.status, (await res.json()).code], [403, 'ask.off']);
    board.req.destroy();
  } finally { await srv.stop(); }
});

test('with --answer: the board allows or denies, the hook prints the decision, the first answer wins', async () => {
  const home = tmp();
  const srv = await startServer(home, 4797, ['--answer']);
  try {
    const conf = JSON.parse(fs.readFileSync(path.join(home, 'answer.json'), 'utf8'));
    assert.equal(conf.url, srv.base);
    assert.equal(fs.statSync(path.join(home, 'answer.json')).mode & 0o077, 0, 'only the owner reads the secret');

    // nobody has the board open: no waiting, no decision
    const t0 = Date.now();
    assert.deepEqual(await runHook(home, PAYLOAD).done, { code: 0, out: '' });
    assert.ok(Date.now() - t0 < 3000, 'the agent is not held');

    const board = openBoard(srv.base);
    await until(() => board.asks);
    assert.deepEqual([board.asks.on, board.asks.can], [true, true]);
    const token = await pageToken(srv.base);

    // allow
    let hook = runHook(home, PAYLOAD);
    let ask = (await until(() => board.asks.list[0] && board.asks))?.list[0];
    assert.deepEqual([ask.sid, ask.tool, ask.desc], ['sess-live-0001', 'Bash', 'Ship it']);
    assert.ok(!ask.cmd.includes('s3cr3tvalue99'), 'the board never sees the secret');
    // what must not be enough to answer
    assert.equal((await answer(srv.base, 'wrong', { id: ask.id, behavior: 'allow' })).status, 403);
    assert.equal((await answer(srv.base, token, { id: ask.id, behavior: 'allow' }, { Origin: 'http://evil.example' })).status, 403);
    assert.equal((await answer(srv.base, token, { id: ask.id, behavior: 'whatever' })).status, 400);
    assert.equal((await fetch(srv.base + '/api/ask', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 403, 'only the hook, with the secret, opens a request');
    assert.equal(board.asks.list.length, 1, 'still waiting');
    assert.equal((await answer(srv.base, token, { id: ask.id, behavior: 'allow' })).status, 200);
    let r = await hook.done;
    assert.deepEqual(JSON.parse(r.out), { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } });
    assert.equal((await answer(srv.base, token, { id: ask.id, behavior: 'deny' })).status, 404, 'a second answer is refused');
    await until(() => board.asks.list.length === 0);

    // deny
    hook = runHook(home, PAYLOAD);
    ask = (await until(() => board.asks.list[0] && board.asks)).list[0];
    assert.equal((await answer(srv.base, token, { id: ask.id, behavior: 'deny' })).status, 200);
    r = await hook.done;
    assert.equal(JSON.parse(r.out).hookSpecificOutput.decision.behavior, 'deny');
    assert.ok(JSON.parse(r.out).hookSpecificOutput.decision.message);

    // answered in the terminal: Claude Code lets go of the hook and the request leaves the board
    hook = runHook(home, PAYLOAD);
    await until(() => board.asks.list.length === 1);
    hook.child.kill('SIGKILL');
    await until(() => board.asks.list.length === 0);

    // questions and plans are never held: they need more than a yes or no
    assert.deepEqual(await runHook(home, { ...PAYLOAD, tool_name: 'AskUserQuestion', tool_input: {} }).done, { code: 0, out: '' });
    board.req.destroy();
  } finally { await srv.stop(); }
  assert.equal(fs.existsSync(path.join(home, 'answer.json')), false, 'the server removes answer.json on exit');
});

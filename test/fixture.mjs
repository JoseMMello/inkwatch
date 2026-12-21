// Shared test fixture: copies examples/demo-shop into a temp folder (its own git repo), writes a scripted
// Claude Code session log + transcript for it, and starts a server that never touches your real
// ~/.inkwatch or ~/.claude (INKWATCH_HOME and CLAUDE_CONFIG_DIR point into the temp folder).
// Used by the browser tests and by scripts/docs-media.mjs (screenshots and the README GIF).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const SERVER = path.join(REPO, 'server.mjs');
export const DEMO = path.join(REPO, 'examples', 'demo-shop');

// ---------- Playwright ----------
export async function playwright() {
  if (process.env.PLAYWRIGHT_CORE) return import(process.env.PLAYWRIGHT_CORE);
  try { return await import('playwright-core'); } catch {
    console.error('playwright-core not found: run `npm install` (dev dependency) or set PLAYWRIGHT_CORE=/path/to/playwright-core/index.mjs');
    process.exit(2);
  }
}
export const launchOpts = (engine) => ({ headless: true, ...(engine === 'chromium' && process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });

// ---------- workspace ----------
export function workspace(prefix = 'iw-test-', fixedDir = null) {
  // fixedDir: a stable, readable location (used for README screenshots), recreated from scratch
  if (fixedDir) { fs.rmSync(fixedDir, { recursive: true, force: true }); fs.mkdirSync(fixedDir, { recursive: true }); }
  const T = fixedDir ? fs.realpathSync(fixedDir) : fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  const HOME = path.join(T, 'data');
  const CLAUDE = path.join(T, 'claude');
  const SHOP = path.join(T, 'demo-shop');
  fs.mkdirSync(HOME, { mode: 0o700 });
  fs.mkdirSync(path.join(CLAUDE, 'skills'), { recursive: true });
  fs.cpSync(DEMO, SHOP, { recursive: true });
  const git = (...a) => execFileSync('git', a, { cwd: SHOP, stdio: 'ignore' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'demo@example.com'); git('config', 'user.name', 'demo');
  git('config', 'commit.gpgsign', 'false');
  git('add', '.'); git('commit', '-q', '-m', 'demo-shop');
  // the project-scoped hook entry, as ./install.sh --project would write it (shows up in Setup → hooks)
  fs.mkdirSync(path.join(SHOP, '.claude'), { recursive: true });
  const hook = { type: 'command', command: '"node" "~/.inkwatch/hook.mjs" # inkwatch', timeout: 5 };
  fs.writeFileSync(path.join(SHOP, '.claude', 'settings.local.json'), JSON.stringify({ hooks: Object.fromEntries(
    ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'Stop'].map((e) => [e, [{ ...(e.includes('Tool') ? { matcher: '*' } : {}), hooks: [hook] }]])) }, null, 2));
  return { T, HOME, CLAUDE, SHOP, LOG: path.join(HOME, 'events.jsonl'), cleanup: () => fs.rmSync(T, { recursive: true, force: true }) };
}

export const SID = { main: 'demo-main', rejected: 'demo-plan-rejected', pending: 'demo-pending-tasks', skillTask: 'demo-skill-task', xss: 'demo-plan-xss' };
const slug = (p) => p.replace(/[^A-Za-z0-9]/g, '-');

const PLAN = `# Plan: free-shipping banner

## Changes
1. **web/src/cart.ts**: add \`FREE_SHIPPING_CENTS = 5000\` and \`freeShippingGap(items)\`.
2. **web/src/FreeShippingBanner.tsx** (new): shows "You're $X away from free shipping" or "Free shipping unlocked".
3. **web/src/App.tsx**: render the banner above the cart total.

## Check
Run \`npm test\` in \`web/\`, then \`git diff --stat\`.
`;

// Steps of the main session: [delay-ish order] each with the log events and optional disk changes.
// Returns { steps, transcript } where a step is { events: [...], disk?: (shop) => void, why?: text }.
function mainSession(ws, t0) {
  const S = ws.SHOP, F = (p) => path.join(S, p);
  const tp = path.join(ws.CLAUDE, 'projects', slug(S), `${SID.main}.jsonl`);
  const meta = { host: 'dev-laptop', entry: 'claude-vscode', branch: 'feature/free-shipping' };
  let n = 0;
  const ev = (o) => ({ ts: new Date(t0 + (n++) * 7000).toISOString(), sid: SID.main, cwd: S, proj: S, ...o });
  const steps = [];
  const transcript = [];
  const why = (tid, text) => { transcript.push({ type: 'assistant', message: { id: 'm' + tid, role: 'assistant', content: [{ type: 'text', text }] } }); transcript.push({ type: 'assistant', message: { id: 'm' + tid, role: 'assistant', content: [{ type: 'tool_use', id: tid, name: 'x', input: {} }] } }); };
  const tool = (tool, tid, extra = {}, post = {}, opts = {}) => {
    if (opts.why) why(tid, opts.why);
    // where the edit landed, as Claude Code writes it in the tool result (only the line prefixes matter)
    if (opts.patch) transcript.push({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: tid, content: 'ok' }] }, toolUseResult: { filePath: extra.file, structuredPatch: opts.patch.map(([oldStart, newStart, ops]) => ({ oldStart, newStart, lines: [...ops].map((c) => c + 'x') })) } });
    const pre = ev({ ev: 'PreToolUse', tool, tid, ...extra });
    const done = opts.fail ? ev({ ev: 'PostToolUseFailure', tool, tid, ok: false, ...extra, ...post }) : ev({ ev: 'PostToolUse', tool, tid, ok: true, ...extra, ...post });
    steps.push({ events: [pre], disk: opts.disk });
    steps.push({ events: [done] });
  };
  const todos = (tid, list) => tool('TodoWrite', tid, { todos: list.map(([t, s, a]) => ({ t, s, ...(a ? { a } : {}) })) });
  const T = ['Add the free-shipping threshold to cart.ts', 'Create the FreeShippingBanner component', 'Show the banner in App.tsx', 'Run the web tests', 'Check the API error format'];
  const A = ['Adding the threshold to cart.ts', 'Creating FreeShippingBanner', 'Wiring the banner into App.tsx', 'Running the web tests', 'Checking the API error format'];
  const list = (states) => T.map((t, i) => [t, states[i], states[i] === 'in_progress' ? A[i] : undefined]);

  steps.push({ events: [ev({ ev: 'SessionStart', source: 'startup', model: 'claude-sonnet-4-5', tp, ...meta })] });
  steps.push({ events: [ev({ ev: 'UserPromptSubmit', prompt: 'Add a free-shipping banner to the cart: free shipping over $50. Plan it first, then build it and run the tests.', mode: 'plan', tp, ...meta })] });
  tool('Read', 'r1', { file: F('web/src/cart.ts'), mode: 'plan' }, {}, { why: "Let me look at how the cart computes totals before planning the banner." });
  tool('Read', 'r2', { file: F('web/src/App.tsx'), mode: 'plan' }, {}, { why: 'Now the page that shows the cart, to see where the banner fits.' });
  tool('Grep', 'g1', { pattern: 'formatPrice', path: 'web/src', mode: 'plan' }, {}, { why: 'Checking where prices are formatted so the banner reuses formatPrice.' });
  steps.push({ events: [ev({ ev: 'PreToolUse', tool: 'ExitPlanMode', tid: 'p1', plan: PLAN, mode: 'plan' })] });
  steps.push({ events: [ev({ ev: 'PostToolUse', tool: 'ExitPlanMode', tid: 'p1', ok: true, plan: PLAN, mode: 'acceptEdits' })] });
  todos('t1', list(['in_progress', 'pending', 'pending', 'pending', 'pending']));
  tool('Edit', 'e1', { file: F('web/src/cart.ts'), mode: 'acceptEdits' }, {}, {
    why: 'Plan approved. First the threshold and a helper in cart.ts, so the banner has a single source of truth.',
    patch: [[7, 7, '   ++++++']], // cart.ts has 9 lines: six appended, the first at line 10
    disk: () => fs.appendFileSync(F('web/src/cart.ts'), '\nexport const FREE_SHIPPING_CENTS = 5000\n\nexport function freeShippingGap(items: CartItem[]): number {\n  return Math.max(0, FREE_SHIPPING_CENTS - cartTotal(items))\n}\n'),
  });
  todos('t2', list(['completed', 'in_progress', 'pending', 'pending', 'pending']));
  tool('Write', 'w1', { file: F('web/src/FreeShippingBanner.tsx'), existed: false, mode: 'acceptEdits' }, { wtype: 'create' }, {
    why: 'Creating the banner component; it only needs the cart items.',
    disk: () => fs.writeFileSync(F('web/src/FreeShippingBanner.tsx'), "import { freeShippingGap, formatPrice, type CartItem } from './cart'\n\nexport function FreeShippingBanner({ items }: { items: CartItem[] }) {\n  const gap = freeShippingGap(items)\n  return <p className=\"banner\">{gap === 0 ? 'Free shipping unlocked' : `You're ${formatPrice(gap)} away from free shipping`}</p>\n}\n"),
  });
  todos('t3', list(['completed', 'completed', 'in_progress', 'pending', 'pending']));
  tool('Edit', 'e2', { file: F('web/src/App.tsx'), mode: 'acceptEdits' }, {}, {
    why: 'Showing the banner right above the cart total.',
    disk: () => { const f = F('web/src/App.tsx'); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace("import { cartTotal", "import { FreeShippingBanner } from './FreeShippingBanner'\nimport { cartTotal").replace('      <p>Cart total', '      <FreeShippingBanner items={demoCart} />\n      <p>Cart total')); },
  });
  todos('t4', list(['completed', 'completed', 'completed', 'pending', 'in_progress']));
  tool('Skill', 'sk1', { target: 'api-conventions', mode: 'acceptEdits' }, {}, { why: 'The banner may call the API later, so I will check the project API conventions first.' });
  tool('Read', 'r3', { file: F('.claude/skills/api-conventions/references/errors.md'), mode: 'acceptEdits' }, {}, { why: 'The skill says to read the error format first.' });
  tool('Read', 'r4', { file: F('.claude/skills/api-conventions/references/pagination.md'), mode: 'acceptEdits' });
  tool('Read', 'r5', { file: F('docs/style.md'), mode: 'acceptEdits' }, {}, { why: 'And the general code style it points to.' });
  tool('Read', 'r6', { file: F('api/src/orders.ts'), range: { offset: 10, limit: 5 }, mode: 'acceptEdits' }, {}, { why: 'Checking how orders.ts returns errors today.' });
  todos('t5', list(['completed', 'completed', 'completed', 'in_progress', 'completed']));
  tool('Bash', 'b1', { cmd: 'cd web && npm test', desc: 'Run the web tests', mode: 'acceptEdits' }, { exit: 1, err: 'FAIL src/cart.test.ts > freeShippingGap > is 0 above $50\n  expected 1400 to be 0' }, { fail: true, why: 'Running the web tests.' });
  tool('Edit', 'e3', { file: F('web/src/cart.ts'), mode: 'acceptEdits' }, {}, {
    why: 'The test caught it: the gap must be measured on the total in cents. Fixing freeShippingGap.',
    patch: [[11, 11, '   -++ ']], // the return at line 14 becomes two lines
    disk: () => { const f = F('web/src/cart.ts'); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('return Math.max(0, FREE_SHIPPING_CENTS - cartTotal(items))', 'const total = cartTotal(items)\n  return total >= FREE_SHIPPING_CENTS ? 0 : FREE_SHIPPING_CENTS - total')); },
  });
  tool('Bash', 'b2', { cmd: 'cd web && npm test', desc: 'Run the web tests again', mode: 'acceptEdits' }, { ms: 2400 }, { why: 'Running the tests again.' });
  tool('Bash', 'b3', { cmd: 'git diff --stat', desc: 'Summarize the changes', mode: 'acceptEdits' });
  todos('t6', list(['completed', 'completed', 'completed', 'completed', 'completed']));
  steps.push({ events: [ev({ ev: 'Stop', msg: 'Done: the cart shows a free-shipping banner above $50 and the web tests pass.', tp, mode: 'acceptEdits' })] });
  return { steps, transcript, tp };
}

function otherSessions(ws, t0) {
  const S = ws.SHOP, F = (p) => path.join(S, p);
  let n = 0;
  const ev = (sid, o) => JSON.stringify({ ts: new Date(t0 + (n++) * 5000).toISOString(), sid, cwd: S, proj: S, host: 'dev-laptop', ...o });
  const both = (sid, tool, tid, extra) => [ev(sid, { ev: 'PreToolUse', tool, tid, ...extra }), ev(sid, { ev: 'PostToolUse', tool, tid, ok: true, ...extra })];
  const fakeTp = path.join(ws.HOME, 'fake-transcript.jsonl'); // outside CLAUDE_CONFIG_DIR: must be refused
  fs.writeFileSync(fakeTp, JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'MUST-NOT-APPEAR' }, { type: 'tool_use', id: 'x1' }] } }) + '\n');
  return [
    ev(SID.rejected, { ev: 'SessionStart', source: 'startup', model: 'claude-sonnet-4-5', entry: 'cli', branch: 'main' }),
    ev(SID.rejected, { ev: 'UserPromptSubmit', prompt: 'Plan adding pagination to GET /orders', mode: 'plan' }),
    ...both(SID.rejected, 'Read', 'q1', { file: F('api/src/orders.ts'), mode: 'plan' }),
    ev(SID.rejected, { ev: 'PreToolUse', tool: 'ExitPlanMode', tid: 'q2', mode: 'plan', plan: '# Plan: paginate orders\n\n1. Edit `api/src/orders.ts` to accept `cursor` and `limit`.\n2. Update `api/openapi.yaml`.\n' }),
    ev(SID.rejected, { ev: 'Stop', msg: 'Ok, I will not change it.' }),
    ev(SID.pending, { ev: 'UserPromptSubmit', prompt: 'List what is left for the cart' }),
    ...both(SID.pending, 'TaskCreate', 'c1', { task: { id: '1', subject: 'Write tests first for the cart total' } }),
    ...both(SID.pending, 'TaskCreate', 'c2', { task: { id: '2', subject: 'Polish the footer copy' } }),
    ev(SID.skillTask, { ev: 'UserPromptSubmit', prompt: 'Review the orders API errors' }),
    ...both(SID.skillTask, 'TaskCreate', 'd1', { task: { id: '1', subject: 'Review the orders API errors' } }),
    ...both(SID.skillTask, 'TaskUpdate', 'd2', { task: { id: '1', status: 'in_progress' } }),
    ...both(SID.skillTask, 'Skill', 'd3', { target: 'api-conventions' }),
    ...both(SID.skillTask, 'Read', 'd4', { file: F('.claude/skills/api-conventions/references/errors.md') }),
    ev(SID.skillTask, { ev: 'Stop', msg: 'done' }),
    ev(SID.xss, { ev: 'UserPromptSubmit', prompt: 'plan it', mode: 'plan', tp: fakeTp }),
    ev(SID.xss, { ev: 'PreToolUse', tool: 'ExitPlanMode', tid: 'x1', mode: 'plan', plan: '# Plan <b>x</b>\n\n<img src=x onerror="window.__pwned=1">\n<script>window.__pwned=2</script>\n\n1. Edit `src/app.ts`\n2. Run `npm test`' }),
  ];
}

/** Write the whole scripted log at once (disk changes applied). Returns session ids and paths. */
export function writeDemoLog(ws, { now = Date.now() } = {}) {
  const others = otherSessions(ws, now - 3 * 3600e3);
  const main = mainSession(ws, now - 4 * 60e3);
  for (const s of main.steps) if (s.disk) s.disk();
  writeTranscript(main);
  fs.writeFileSync(ws.LOG, [...others, ...main.steps.flatMap((s) => s.events.map((e) => JSON.stringify(e)))].join('\n') + '\n');
  return main;
}

/** Older sessions now, the main session step by step later (for the live GIF). */
export function prepareLive(ws, { now = Date.now() } = {}) {
  fs.writeFileSync(ws.LOG, otherSessions(ws, now - 3 * 3600e3).join('\n') + '\n');
  const main = mainSession(ws, now - 20e3);
  writeTranscript(main);
  return main;
}
/** Append one step of the main session (re-stamping it to "now" so it reads as live). */
export function playStep(ws, step) {
  if (step.disk) step.disk();
  fs.appendFileSync(ws.LOG, step.events.map((e) => JSON.stringify({ ...e, ts: new Date().toISOString() })).join('\n') + '\n');
}
function writeTranscript(main) {
  fs.mkdirSync(path.dirname(main.tp), { recursive: true });
  fs.writeFileSync(main.tp, [...main.transcript, ...contextLines(main.tp)].map((x) => JSON.stringify({ isSidechain: false, ...x })).join('\n') + '\n');
}

// What the "context" tab reads: the size of each request, one compaction with its summary, and one
// handover to a subagent (the call, its result, and the subagent's own transcript next to the main one).
export const CTX = { agent: 'a1b2c3d4e5f6a7b8c', tid: 'toolu_ctx_agent', prompt: 'Review web/src/cart.ts against the plan.\nReport PASS or FAIL per acceptance criterion. token=SECRET-HANDOVER-TOKEN-1234567890', report: 'VERDICT: PASS\n1. PASS - freeShippingGap covers the empty cart.', summary: 'Summary: the user asked for a free-shipping banner; cart.ts and the banner are done, tests pass.' };
function contextLines(tp) {
  const t0 = Date.now() - 30 * 60e3;
  const at = (min) => new Date(t0 + min * 60e3).toISOString();
  const usage = (n) => ({ input_tokens: 10, cache_read_input_tokens: n - 1010, cache_creation_input_tokens: 1000, output_tokens: 200 });
  const say = (min, id, tokens, content) => ({ type: 'assistant', timestamp: at(min), message: { id, role: 'assistant', model: 'claude-sonnet-4-5', usage: usage(tokens), content } });
  const dir = path.join(tp.replace(/\.jsonl$/, ''), 'subagents');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `agent-${CTX.agent}.meta.json`), JSON.stringify({ agentType: 'squad-qa', description: 'Test the banner', toolUseId: CTX.tid, model: 'claude-haiku-4-5', finished: true }));
  fs.writeFileSync(path.join(dir, `agent-${CTX.agent}.jsonl`), [
    { type: 'user', isSidechain: true, agentId: CTX.agent, timestamp: at(21), message: { role: 'user', content: CTX.prompt } },
    { type: 'assistant', isSidechain: true, timestamp: at(22), message: { id: 's1', role: 'assistant', model: 'claude-haiku-4-5', usage: usage(30000), content: [{ type: 'tool_use', id: 's-read', name: 'Read', input: {} }] } },
    { type: 'system', subtype: 'compact_boundary', isSidechain: true, timestamp: at(23), compactMetadata: { trigger: 'auto', preTokens: 190000, postTokens: 12000 } },
    { type: 'assistant', isSidechain: true, timestamp: at(24), message: { id: 's2', role: 'assistant', model: 'claude-haiku-4-5', usage: usage(180000), content: [{ type: 'tool_use', id: 's-back', name: 'SubagentHandback', input: { message: CTX.report } }] } },
  ].map((x) => JSON.stringify(x)).join('\n') + '\n');
  return [
    say(1, 'c1', 40000, [{ type: 'text', text: 'Reading the cart.' }]),
    say(8, 'c2', 150000, [{ type: 'text', text: 'Editing.' }]),
    { type: 'system', subtype: 'compact_boundary', timestamp: at(12), compactMetadata: { trigger: 'auto', preTokens: 168000, postTokens: 21000 } },
    { type: 'user', isCompactSummary: true, timestamp: at(12), message: { role: 'user', content: CTX.summary } },
    say(14, 'c3', 26000, [{ type: 'text', text: 'Back from the summary.' }]),
    say(20, 'c4', 64000, [{ type: 'tool_use', id: CTX.tid, name: 'Agent', input: { subagent_type: 'squad-qa', description: 'Test the banner', prompt: CTX.prompt } }]),
    { type: 'user', timestamp: at(25), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: CTX.tid, content: [{ type: 'text', text: CTX.report }] }] }, toolUseResult: { status: 'completed', agentId: CTX.agent, totalTokens: 181000, totalDurationMs: 180000, totalToolUseCount: 2 } },
    say(26, 'c5', 71000, [{ type: 'text', text: 'QA passed.' }]),
  ];
}

// ---------- server ----------
export function startServer(ws, { port, args = [], env = {} } = {}) {
  return new Promise((resolve) => {
    const proc = spawn(process.execPath, [SERVER, '--port', String(port), ...args], {
      env: { ...process.env, INKWATCH_HOME: ws.HOME, INKWATCH_LOG: '', AGENT_WATCH_LOG: '', AGENT_WATCH_HOME: '', CLAUDE_CONFIG_DIR: ws.CLAUDE, INKWATCH_LANG: 'en', ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    const done = (code) => resolve({ proc, out, code, base: `http://127.0.0.1:${port}` });
    proc.stdout.on('data', (d) => { out += d; if (/^log: /m.test(out)) done(); });
    proc.stderr.on('data', (d) => { out += d; });
    proc.on('exit', (code) => done(code));
  });
}

export function checker(tag) {
  let fails = 0;
  const ok = (cond, msg) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${tag}: ${msg}`); if (!cond) fails++; };
  const finish = () => { console.log(fails ? `\n${fails} failure(s)` : '\nall good'); return fails ? 1 : 0; };
  return { ok, finish };
}

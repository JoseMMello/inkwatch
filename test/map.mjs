// End-to-end test of the "map" tab against examples/demo-shop (copied to a temp folder by
// test/fixture.mjs, with the scripted session), plus a folder without a map and a broken map.
//   node test/map.mjs [chromium|webkit] [screenshot-folder]
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { playwright, launchOpts, workspace, writeDemoLog, startServer, checker, SID } from './fixture.mjs';

const ENGINE = process.argv[2] || 'chromium';
const OUT = process.argv[3] || '';
const { ok, finish } = checker(ENGINE);
const pw = await playwright();
const ws = workspace('iw-map-');
const S = ws.SHOP;
writeDemoLog(ws);
// api/AGENTS.md with HTML that must come out escaped
fs.appendFileSync(path.join(S, 'api', 'AGENTS.md'), '\n<script>window.__pwned=1</script>\n<img src=x onerror="window.__pwned=2">\n');
// a new project folder outside the map (drift)
fs.mkdirSync(path.join(S, 'new-service'));
fs.writeFileSync(path.join(S, 'new-service', 'package.json'), '{"name":"new-service"}\n');

// folder without a map: child repos (folders mode) + a plain folder
const NOMAP = path.join(ws.T, 'company');
for (const d of ['shop-web', 'orders-api', 'docs']) fs.mkdirSync(path.join(NOMAP, d), { recursive: true });
fs.writeFileSync(path.join(NOMAP, 'shop-web', 'package.json'), JSON.stringify({ name: 'shop-web', dependencies: { react: '18.3.1' } }));
fs.writeFileSync(path.join(NOMAP, 'orders-api', 'go.mod'), 'module orders\n');
fs.writeFileSync(path.join(NOMAP, 'shop-web', 'index.ts'), 'export {};\n');
// folder with a broken map
const BROKEN = path.join(ws.T, 'broken');
fs.mkdirSync(path.join(BROKEN, 'a'), { recursive: true });
fs.writeFileSync(path.join(BROKEN, 'system-map.json'), JSON.stringify({ services: [
  { id: 'a', name: 'A', path: 'a/', kind: 'frontend' }, { id: 'a', name: 'A again', path: 'a/', kind: 'frontend' },
], links: [{ from: 'a', to: 'b', type: 'http' }] }));
const SID_NOMAP = 'map-nomap', SID_BROKEN = 'map-broken';
const old = Date.now() - 5 * 3600e3;
fs.appendFileSync(ws.LOG, [
  { ts: new Date(old).toISOString(), sid: SID_NOMAP, cwd: NOMAP, proj: NOMAP, ev: 'SessionStart', source: 'startup' },
  { ts: new Date(old + 1000).toISOString(), sid: SID_NOMAP, cwd: NOMAP, proj: NOMAP, ev: 'PostToolUse', tool: 'Read', tid: 'n1', ok: true, file: path.join(NOMAP, 'shop-web', 'index.ts') },
  { ts: new Date(old + 2000).toISOString(), sid: SID_BROKEN, cwd: BROKEN, proj: BROKEN, ev: 'SessionStart', source: 'startup' },
].map((o) => JSON.stringify(o)).join('\n') + '\n');

const srv = await startServer(ws, { port: 4786 });
const BASE = srv.base;
const req = (pathname, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve) => {
  const r = http.request(BASE + pathname, { method, headers }, (res) => { let d = ''; res.on('data', (c) => { d += c; }); res.on('end', () => resolve({ status: res.statusCode, body: d })); });
  r.on('error', (e) => resolve({ status: 0, body: String(e) }));
  r.end(body);
});
const browser = await pw[ENGINE].launch(launchOpts(ENGINE));
async function open(width, scheme = 'light', locale = 'en-US') {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: scheme, deviceScaleFactor: 1, locale });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(String(e)));
  p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await p.goto(BASE);
  await p.waitForSelector('#conn.on', { timeout: 8000 });
  return { ctx, p, errors };
}
// wide live tab: the side list is the session picker; elsewhere the select in the header
const pick = async (p, sid) => { if (await p.locator('#session').isVisible()) await p.selectOption('#session', sid); else await p.click(`#bdSess button[data-sid="${sid}"]`); await p.waitForTimeout(400); };
const noHScroll = (p) => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

try {
  const api = JSON.parse((await req(`/api/map?session=${SID.main}`)).body);
  ok(api.mode === 'map' && api.errors.length === 0 && api.services.length === 6 && api.links.length === 5, `/api/map: demo-shop map is valid (${api.services.length} services, ${api.links.length} links)`);
  ok((await req('/api/map?session=nope')).status === 404, 'unknown session: 404');
  const nt = await req('/api/map/new', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ session: SID_NOMAP, content: '{}' }) });
  ok(nt.status === 403 && !fs.existsSync(path.join(NOMAP, 'system-map.json')), `create map without token → ${nt.status}, nothing written`);
  const web = api.overlay.nodes.web;

  // ---------- demo-shop map (1440, light) ----------
  {
    const { ctx, p, errors } = await open(1440);
    await pick(p, SID.main);
    await p.click('#tabMap');
    await p.waitForSelector('#mapSvg .node[data-id="web"]', { timeout: 6000 });
    const lit = await p.$$eval('#mapSvg .node.lit', (els) => els.map((e) => e.dataset.id).sort());
    ok(JSON.stringify(lit) === '["api","web"]', `lit nodes: ${lit.join(', ')}`);
    ok(await p.locator('#mapSvg .node.now').getAttribute('data-id') === 'web' && await p.locator('#mapSvg .node.now .ring').count() === 1, 'pulsing dot on web (last action)');
    const cnt = await p.locator('#mapSvg .node[data-id="web"] .cnt').textContent();
    ok(cnt === `${web.reads} read · ${web.edits} edited`, `web counter: "${cnt}"`);
    ok((await p.locator('#mapSvg .node[data-id="api"] .cnt').textContent()) === '1 read', 'api counter: 1 read');
    ok(await p.locator('#mapSvg .edge').count() === 5 && await p.locator('#mapSvg path.ln[marker-end]').count() === 5, 'all links drawn, with arrows');
    ok(await p.locator('#mapSvg .edge.async').count() === 2, 'queue and event links dashed');
    ok(await p.locator('#mapSvg .edge .el text', { hasText: 'event' }).count() === 1 && await p.locator('#mapSvg .edge .el text', { hasText: 'queue' }).count() === 1, 'link type labels');
    const drift = p.locator('#mapDrift:not([hidden])');
    ok(await drift.count() === 1 && /Possible drift/.test(await drift.textContent()) && /heuristic/.test(await drift.textContent()), '"Possible drift" card marked as heuristic');
    ok(await p.locator('#mapDrift li[data-drift="project"]', { hasText: 'new-service/' }).count() === 1, 'drift: new-service/ (package.json) outside the map');
    ok(await p.locator('#mapDrift li[data-drift="unmapped"]', { hasText: 'docs/style.md' }).count() === 1, 'drift: docs/style.md touched without a service');
    await p.click('#mapTrail');
    await p.waitForSelector('#mapSvg .pbadge', { timeout: 3000 });
    const steps = await p.$$eval('#mapSvg .node', (els) => Object.fromEntries(els.map((e) => [e.dataset.id, [...e.querySelectorAll('.pbadge')].map((b) => b.dataset.step)]).filter(([, v]) => v.length)));
    ok(JSON.stringify(steps) === JSON.stringify({ web: ['1', '3'], api: ['2'] }), `session path badges: ${JSON.stringify(steps)}`);
    if (OUT) { await p.waitForTimeout(400); await p.screenshot({ path: path.join(OUT, `map-1440-light-${ENGINE}.png`) }); }
    // side panel
    await p.click('#mapSvg .node[data-id="api"]');
    await p.waitForSelector('#mapAgentsBody h1', { timeout: 4000 });
    const panel = await p.locator('#mapPanel').textContent();
    ok(/Orders API/.test(panel) && /back-end/.test(panel) && /checkout team/.test(panel) && /charges the card/.test(panel), 'panel: name, kind, owner, description');
    ok(await p.locator('#mapPanel [data-goto="web"]').count() === 1 && await p.locator('#mapPanel [data-goto="payments"]').count() === 1, 'panel: incoming and outgoing links');
    ok(/Never/.test(await p.locator('#mapAgentsBody b').first().textContent()), 'AGENTS.md rendered (Markdown)');
    ok(await p.evaluate(() => !window.__pwned && !document.querySelector('#mapAgentsBody script, #mapAgentsBody img')), 'AGENTS.md HTML escaped');
    await p.click('#mapPanel [data-open-file$="openapi.yaml"]');
    await p.waitForSelector('#mapSide #diffPanel:not([hidden]) .src', { timeout: 5000 });
    ok(/Create an order/.test(await p.locator('#diffBody').textContent()), 'contract opens in the file viewer');
    await p.keyboard.press('Escape'); await p.waitForTimeout(150);
    // agent file → diff
    await p.click('#mapSvg .node[data-id="web"]');
    await p.waitForSelector('#mapPanel [data-file$="web/src/cart.ts"]', { timeout: 3000 });
    if (OUT) { await p.waitForTimeout(300); await p.screenshot({ path: path.join(OUT, `map-panel-1440-light-${ENGINE}.png`) }); }
    await p.click('#mapPanel [data-file$="web/src/cart.ts"]');
    await p.waitForSelector('#mapSide #diffPanel:not([hidden]) .diff .add', { timeout: 5000 });
    ok(/FREE_SHIPPING_CENTS/.test(await p.locator('#diffBody').textContent()) && await p.locator('#mapPanel').isHidden(), 'edited file opens as a diff next to the map');
    await p.click('#diffClose');
    await p.waitForSelector('#mapPanel:not([hidden])', { timeout: 3000 });
    await p.keyboard.press('Escape'); await p.waitForTimeout(300);
    ok(await p.locator('#mapPanel').isHidden(), 'Esc closes the panel');
    const tr0 = await p.locator('#mapVp').getAttribute('transform');
    await p.click('#mapZoomIn');
    const tr1 = await p.locator('#mapVp').getAttribute('transform');
    const box = await p.locator('#mapCanvas').boundingBox();
    await p.mouse.move(box.x + 30, box.y + 30); await p.mouse.down(); await p.mouse.move(box.x + 130, box.y + 60, { steps: 5 }); await p.mouse.up();
    const tr2 = await p.locator('#mapVp').getAttribute('transform');
    await p.click('#mapFit');
    const tr3 = await p.locator('#mapVp').getAttribute('transform');
    ok(tr0 !== tr1 && tr1 !== tr2 && tr3 === tr0, 'zoom, drag and "fit"');
    await p.click('#tabLive');
    ok(await p.locator('#main > #diffPanel').count() === 1, 'the diff panel goes back to the live tab');
    ok(errors.length === 0, `no console errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
    await ctx.close();
  }

  // ---------- dark, pt-BR ----------
  {
    const { ctx, p, errors } = await open(1440, 'dark', 'pt-BR');
    await pick(p, SID.main);
    await p.click('#tabMap');
    await p.waitForSelector('#mapSvg .node.lit', { timeout: 6000 });
    ok(await p.evaluate(() => getComputedStyle(document.body).backgroundColor) === 'rgb(28, 30, 36)', 'dark theme');
    ok(await p.locator('#mapSvg .edge .el text', { hasText: 'evento' }).count() === 1 && /lidos?/.test(await p.locator('#mapSvg .node[data-id="web"] .cnt').textContent()), 'map labels in Portuguese');
    await p.click('#mapSvg .node[data-id="payments"]');
    await p.waitForSelector('#mapAgentsBody h1', { timeout: 4000 });
    if (OUT) { await p.waitForTimeout(400); await p.screenshot({ path: path.join(OUT, `map-1440-dark-${ENGINE}.png`) }); }
    ok(errors.length === 0, `dark: no console errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
    await ctx.close();
  }

  // ---------- 1280 and phone ----------
  {
    const { ctx, p, errors } = await open(1280);
    await pick(p, SID.main);
    await p.click('#tabMap');
    await p.waitForSelector('#mapSvg .node.lit', { timeout: 6000 });
    await p.click('#mapSvg .node[data-id="web"]');
    await p.waitForSelector('#mapPanel:not([hidden])', { timeout: 3000 });
    ok(await noHScroll(p), '1280 with the panel open: no horizontal scroll');
    ok(errors.length === 0, `1280: no console errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
    await ctx.close();
  }
  {
    const { ctx, p, errors } = await open(390);
    await pick(p, SID.main);
    await p.click('#tabMap');
    await p.waitForSelector('#mapList .mnode', { timeout: 6000 });
    ok(await p.locator('#mapCanvas').isHidden() && await p.locator('#mapList .mnode.lit').count() === 2, '390: becomes a list, touched services highlighted');
    await p.click('#mapList .mnode[data-id="api"]');
    await p.waitForSelector('#mapPanel:not([hidden])', { timeout: 3000 });
    ok(await noHScroll(p), '390: no horizontal scroll (with panel)');
    ok(errors.length === 0, `390: no console errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
    await ctx.close();
  }

  // ---------- broken map ----------
  {
    const { ctx, p, errors } = await open(1440);
    await pick(p, SID_BROKEN);
    await p.click('#tabMap');
    await p.waitForSelector('#mapErrors:not([hidden])', { timeout: 6000 });
    const t = await p.locator('#mapErrors').textContent();
    ok(/repeated/.test(t) && /"b" is not the id/.test(t), 'invalid map: errors listed (repeated id, link to a missing id)');
    ok(await p.locator('#mapSvg .node[data-id="a"]').count() === 1, 'and what is valid is still drawn');
    await p.selectOption('#lang', 'pt-BR');
    await p.waitForFunction(() => /repetido/.test(document.querySelector('#mapErrors').textContent));
    ok(true, 'validation errors translated by code (pt-BR: "repetido")');
    await p.selectOption('#lang', 'en');
    ok(errors.length === 0, `broken map: no console errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
    await ctx.close();
  }

  // ---------- no map: folders + create system-map.json ----------
  {
    const { ctx, p, errors } = await open(1440);
    await pick(p, SID_NOMAP);
    await p.click('#tabMap');
    await p.waitForSelector('#mapCreate:not([hidden])', { timeout: 6000 });
    const ids = await p.$$eval('#mapSvg .node', (els) => els.map((e) => e.dataset.id).sort());
    ok(JSON.stringify(ids) === '["orders-api","shop-web"]', `folders mode: only project-like folders (${ids.join(', ')})`);
    ok(await p.locator('#mapSvg .node.lit[data-id="shop-web"]').count() === 1, 'folders mode: session overlay works too');
    ok(/"kind": "frontend"/.test(await p.locator('#mapCreate').textContent()), 'card shows the format and the starter map');
    await p.click('#mapCreateBtn');
    await p.waitForSelector('#editor[open]', { timeout: 3000 });
    ok(JSON.parse(await p.locator('#edText').inputValue()).services.length === 2, 'editor opens with the starter map');
    await p.click('#edSave');
    await p.waitForSelector('#edConfirm:not([hidden])', { timeout: 3000 });
    ok((await p.locator('#edDest').textContent()) === path.join(NOMAP, 'system-map.json') && !fs.existsSync(path.join(NOMAP, 'system-map.json')), 'confirms the exact path first, nothing written');
    await p.click('#edConfirmYes');
    await p.waitForSelector('#edDone:not([hidden])', { timeout: 4000 });
    ok(fs.readdirSync(NOMAP).sort().join(',') === 'docs,orders-api,shop-web,system-map.json', 'wrote only system-map.json');
    await p.click('#edCancel');
    await p.waitForFunction(() => /system-map\.json$/.test(document.querySelector('#mapPath').textContent.split(' · ')[0]), null, { timeout: 5000 });
    ok(await p.locator('#mapCreate').isHidden(), 'the tab now uses the new map');
    const again = await p.evaluate(async (sid) => {
      const r = await fetch('/api/map/new', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Inkwatch-Token': document.querySelector('meta[name="iw-token"]').content }, body: JSON.stringify({ session: sid, content: '{"services":[{"id":"a","name":"A","path":"a","kind":"data"}]}' }) });
      return [r.status, (await r.json()).code];
    }, SID_NOMAP);
    ok(again[0] === 409 && again[1] === 'file.exists', `create again → ${again} (no overwrite)`);
    ok(errors.filter((e) => !/409/.test(e)).length === 0, `no console errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
    await ctx.close();
  }
} finally {
  await browser.close();
  srv.proc.kill();
  ws.cleanup();
}
process.exit(finish());

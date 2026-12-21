// End-to-end test of the live view, file viewer, Setup tab and language switch, against a scripted
// session over examples/demo-shop (see test/fixture.mjs). Never touches your real ~/.inkwatch or ~/.claude.
//   node test/e2e.mjs [chromium|webkit] [screenshot-folder]
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { playwright, launchOpts, workspace, writeDemoLog, startServer, checker, SID, REPO, CTX } from './fixture.mjs';

const ENGINE = process.argv[2] || 'chromium';
const OUT = process.argv[3] || '';
const { ok, finish } = checker(ENGINE);
const pw = await playwright();
const ws = workspace('iw-e2e-');
writeDemoLog(ws);
const srv = await startServer(ws, { port: 4781 });
const URL0 = srv.base;
const ROOT = ws.SHOP;
const SKILLS = path.join(ROOT, '.claude', 'skills');
const browser = await pw[ENGINE].launch(launchOpts(ENGINE));

async function page(width, scheme = 'light', locale = 'en-US') {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: scheme, deviceScaleFactor: 1, locale });
  const p = await ctx.newPage();
  const errors = [];
  p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  p.on('pageerror', (e) => errors.push(String(e)));
  const external = [];
  p.on('request', (r) => { if (!r.url().startsWith(URL0) && !r.url().startsWith('data:')) external.push(r.url()); });
  await p.goto(URL0);
  await p.waitForSelector('#conn.on', { timeout: 8000 });
  await p.waitForTimeout(300);
  return { ctx, p, errors, external };
}
// wide live tab: the side list is the session picker; elsewhere the select in the header
const pick = async (p, sid) => { if (await p.locator('#session').isVisible()) await p.selectOption('#session', sid); else await p.click(`#bdSess button[data-sid="${sid}"]`); await p.waitForTimeout(350); };

try {
  // ---------------- live ----------------
  {
    const { ctx, p, errors, external } = await page(1440);
    ok(await p.locator('#session').inputValue() === SID.main, 'follows the most recent session by itself');
    ok(await p.locator('html').getAttribute('lang') === 'en', 'English by default (browser in en-US)');
    ok((await p.title()) === 'inkwatch' && (await p.locator('#brand').innerHTML()) === 'ink<em>watch</em>', 'page title and wordmark come from brand.json');
    const opt = await p.locator(`#session option[value="${SID.main}"]`).textContent();
    ok(/demo-shop · feature\/free-shipping · today/.test(opt) && /VS Code/.test(opt), `session label: "${opt.trim()}"`);
    ok((await p.locator('#wherePath').textContent()).trim() === ROOT, '"Where this session is" shows the full path');
    const facts = await p.locator('#whereFacts').textContent();
    ok(/dev-laptop/.test(facts) && /started fresh/.test(facts) && /claude-sonnet-4-5/.test(facts) && /accepting edits/.test(facts), 'facts: machine, origin, model, mode');
    const verbs = await p.locator('#timeline .row .verb').allTextContents();
    for (const v of ['you asked', 'created', 'edited', 'ran', 'read', 'ended the turn', 'presented the plan', 'used the skill']) ok(verbs.includes(v), `timeline has "${v}"`);
    ok(await p.locator('#timeline .row.fail').count() === 1 && /exit 1/.test(await p.locator('#timeline .row.fail .badge').first().textContent()), 'failed command in red with its exit code');
    const banner = p.locator('#tree .file[data-path$="/FreeShippingBanner.tsx"]');
    ok(await banner.count() === 1 && /created/.test(await banner.textContent()), 'FreeShippingBanner.tsx marked "created"');
    const cart = p.locator('#tree .file[data-path$="/web/src/cart.ts"]');
    ok(/edited ×2/.test(await cart.textContent()) && /read/.test(await cart.textContent()), 'cart.ts: edited ×2 and read');
    ok(/free-shipping banner/.test(await p.locator('#prompt').textContent()), 'Now card shows the last request');
    ok(await p.locator('#bdTasks .bd-card').count() === 5 && /all done/.test(await p.locator('#task .current-task').textContent()), 'task list: 5 items, all done');
    ok(/ago/.test(await p.locator('#ago').textContent()), `last action shows relative time ("${(await p.locator('#ago').textContent()).trim()}")`);
    ok(/tests pass/.test(await p.locator('#timeline .row.kind-stop').first().textContent()), 'end of turn shows the final message');

    await banner.click();
    await p.waitForSelector('#diffBody .diff', { timeout: 5000 });
    ok(await p.locator('#diffBody .ln.add').count() >= 3 && /new/.test(await p.locator('#diffStats').textContent()), 'new file opens as a diff against nothing');
    await cart.click();
    await p.waitForFunction(() => /FREE_SHIPPING_CENTS/.test(document.querySelector('#diffBody').textContent), null, { timeout: 5000 });
    ok(/FREE_SHIPPING_CENTS/.test(await p.locator('#diffBody').textContent()), 'tracked file diff (cart.ts)');
    if (OUT) await p.screenshot({ path: path.join(OUT, `e2e-live-1440-light-${ENGINE}.png`) });
    await p.click('#viewTabs [data-view="content"]');
    await p.waitForSelector('#diffBody .src .sl');
    ok((await p.locator('#panelTitle').textContent()) === 'File', 'content tab of an edited file');
    await p.click('#diffClose');

    await p.click('#fErrors'); await p.waitForTimeout(150);
    ok(await p.locator('#timeline .row').count() === await p.locator('#timeline .row.fail').count(), '"errors only" filter');
    await p.click('#fErrors');
    await p.click('#fReads'); await p.waitForTimeout(150);
    ok(await p.locator('#timeline .row .verb', { hasText: /^read$/ }).count() === 0, '"hide reads" filter');
    await p.click('#fReads');
    const used = p.locator('#bdTasks .bd-card .badge.b-skill');
    ok(await used.count() === 1 && /used api-conventions/.test(await used.textContent()), 'task shows the skill used while it was in progress');

    ok(errors.length === 0, `no console errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
    const st = await p.evaluate(async (sid) => [(await fetch(`/diff?session=${sid}&file=/etc/passwd`)).status, (await fetch(`/diff?session=${sid}&file=../../../etc/passwd`)).status], SID.main);
    ok(st[0] === 403 && st[1] === 403, `diff outside the folder and with ../ refused (${st})`);
    ok(external.length === 0, `no request leaves the machine${external.length ? ': ' + external.join(' ') : ''}`);
    await ctx.close();
  }

  // ---------------- language ----------------
  {
    const { ctx, p, errors } = await page(1440, 'light', 'pt-BR');
    ok(await p.locator('html').getAttribute('lang') === 'pt-BR' && (await p.locator('#tabLive').textContent()) === 'ao vivo', 'browser in pt-BR: UI in Portuguese automatically');
    const verbs = await p.locator('#timeline .row .verb').allTextContents();
    ok(['você pediu', 'criou', 'editou', 'rodou', 'terminou o turno'].every((v) => verbs.includes(v)), 'timeline verbs in Portuguese');
    ok(/hoje/.test(await p.locator(`#session option[value="${SID.main}"]`).textContent()), 'dates via Intl in Portuguese ("hoje")');
    ok(/há /.test(await p.locator('#ago').textContent()), 'relative time in Portuguese');
    await p.selectOption('#lang', 'en');
    await p.waitForFunction(() => document.querySelector('#tabLive').textContent === 'live');
    ok((await p.locator('#timeline .row.kind-prompt .verb').first().textContent()) === 'you asked', 'language toggle switches to English live');
    await p.reload(); await p.waitForSelector('#conn.on');
    await p.waitForFunction(() => document.querySelector('#tabLive').textContent === 'live');
    ok(true, 'choice remembered after reload (localStorage)');
    await p.selectOption('#lang', 'pt-BR');
    await p.waitForFunction(() => document.querySelector('#tabLive').textContent === 'ao vivo');
    await p.click('#tree .file[data-path$="/FreeShippingBanner.tsx"]');
    await p.waitForSelector('#diffBody .diff');
    ok(/novo/.test(await p.locator('#diffStats').textContent()), 'diff panel in Portuguese');
    const msg = await p.evaluate(async (sid) => { const r = await fetch(`/file?session=${sid}&file=/etc/passwd`); const j = await r.json(); return srvMsg(j); }, SID.main);
    ok(/fora da pasta da sessão/.test(msg), `server error code translated on the client ("${msg}")`);
    if (OUT) await p.screenshot({ path: path.join(OUT, `e2e-live-pt-BR-${ENGINE}.png`) });
    ok(errors.filter((e) => !/403/.test(e)).length === 0, `pt-BR: no console errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
    await ctx.close();
  }

  // ---------------- setup ----------------
  const OUTSIDE = path.join(path.dirname(ROOT), 'outside-skill');
  fs.mkdirSync(OUTSIDE, { recursive: true });
  fs.writeFileSync(path.join(OUTSIDE, 'SKILL.md'), '---\nname: link-outside\ndescription: skill outside the project\n---\n');
  fs.symlinkSync(OUTSIDE, path.join(SKILLS, 'link-outside'));
  {
    const { ctx, p, errors } = await page(1440);
    await pick(p, SID.main);
    await p.click('#tabSetup');
    await p.waitForSelector('#skillsList .skill', { timeout: 5000 });
    const card = p.locator('#skillsList .skill', { hasText: 'api-conventions' });
    ok(await card.count() === 1 && /project/.test(await card.textContent()), 'Setup lists api-conventions (project scope)');
    ok(/Conventions for the demo-shop/.test(await card.textContent()), 'shows "what it\'s for" (description)');
    ok(/used 2×/.test(await card.textContent()), `usage count: "${(await card.locator('.used').textContent()).trim()}"`);
    ok(/\.claude\/skills\/<name>\/SKILL\.md/.test(await p.locator('#setupExplain').textContent()), 'explains where skills and AGENTS.md live');
    ok((await card.locator('.sp').textContent()).trim() === '.claude/skills/api-conventions/SKILL.md', 'skill path relative to the project');
    ok(/AGENTS\.md/.test(await p.locator('#memory').textContent()) && /exists/.test(await p.locator('#memory').textContent()), 'memory card lists AGENTS.md');
    ok(/PreToolUse/.test(await p.locator('#hooks').textContent()) && await p.locator('#hooks .badge.ours').count() >= 1, 'hooks card shows the project hook (yellow = ours)');
    ok(/read-only|view/.test(await p.locator('#skillsList .skill', { hasText: 'link-outside' }).textContent()), 'symlinked skill pointing outside is read-only');

    await p.click('#showSugs'); await p.waitForTimeout(150);
    ok(await p.locator('#sugs .sug').count() === 6, 'six starter skills');
    await p.click('[data-starter="tests-first"]');
    await p.waitForSelector('#editor[open]');
    ok(/name: tests-first/.test(await p.locator('#edText').inputValue()) && /Tests first/.test(await p.locator('#edText').inputValue()), 'template opens in the editor (English body)');
    await p.click('#edSave');
    await p.waitForSelector('#edConfirm:not([hidden])');
    const dest = (await p.locator('#edDest').textContent()).trim();
    ok(dest === path.join(SKILLS, 'tests-first', 'SKILL.md') && !fs.existsSync(path.join(SKILLS, 'tests-first')), `save first shows the exact destination (${dest}) and writes nothing`);
    await p.click('#edConfirmYes');
    await p.waitForSelector('#edMsg.ok', { timeout: 5000 });
    ok(fs.existsSync(path.join(SKILLS, 'tests-first', 'SKILL.md')), 'confirm creates .claude/skills/tests-first/SKILL.md');
    ok(/tests-first\/SKILL\.md$/.test(await p.locator('#edDone:not([hidden]) #edDonePath').textContent()), '"created at <path>" with a copy button');
    await p.click('#edCancel');
    await p.waitForTimeout(400);
    if (OUT) await p.screenshot({ path: path.join(OUT, `e2e-setup-1440-light-${ENGINE}.png`), fullPage: true });

    await card.locator('[data-open]').click();
    await p.waitForFunction(() => document.querySelector('#edText').value.includes('api-conventions'));
    const stamp = `\n<!-- edited by the test ${Date.now()} -->\n`;
    await p.locator('#edText').evaluate((el, s) => { el.value += s; }, stamp);
    await p.click('#edSave');
    await p.waitForSelector('#edMsg.ok', { timeout: 5000 });
    const file = path.join(SKILLS, 'api-conventions', 'SKILL.md');
    ok(fs.readFileSync(file, 'utf8').includes(stamp.trim()) && !fs.readFileSync(file + '.bak', 'utf8').includes(stamp.trim()), 'edit + save writes SKILL.md and keeps SKILL.md.bak');
    await p.click('#edCancel');

    // pending-task suggestion (uses the tests-first skill just created)
    await p.click('#tabLive');
    await pick(p, SID.pending);
    await p.waitForTimeout(400);
    const sug = await p.locator('#bdTasks .bd-card .badge.b-suggest').allTextContents();
    ok(sug.some((x) => /tests-first/.test(x)), `pending tests task gets "suggestion: tests-first" (${sug.join(', ')})`);
    ok(!/suggestion/.test(await p.locator('#bdTasks .bd-card', { hasText: 'footer' }).textContent()), 'unrelated task gets no suggestion');
    ok(errors.length === 0, `Setup: no console errors${errors.length ? ': ' + errors.join(' | ') : ''}`);

    const token = await p.locator('meta[name="iw-token"]').getAttribute('content');
    const r = await p.evaluate(async ({ sid, token }) => {
      const post = (url, body, headers) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ session: sid, ...body }) }).then(async (x) => [x.status, (await x.json()).code]);
      return {
        noToken: await post('/api/skill/save', { id: 'p0/api-conventions', content: 'x' }, {}),
        traversal: await post('/api/skill/save', { id: 'p0/../../etc', content: 'x' }, { 'X-Inkwatch-Token': token }),
        badName: await post('/api/skill/new', { name: '../out', content: 'x' }, { 'X-Inkwatch-Token': token }),
        symlink: await post('/api/skill/save', { id: 'p0/link-outside', content: 'x' }, { 'X-Inkwatch-Token': token }),
        exists: await post('/api/skill/new', { name: 'api-conventions', content: 'x' }, { 'X-Inkwatch-Token': token }),
      };
    }, { sid: SID.main, token });
    ok(r.noToken[0] === 403 && r.noToken[1] === 'token.invalid', `no token: ${r.noToken}`);
    ok(r.traversal[0] >= 400, `id with ../: ${r.traversal}`);
    ok(r.badName[0] === 400 && r.badName[1] === 'skill.badname', `name with ../: ${r.badName}`);
    ok(r.symlink[0] === 403, `symlink outside: ${r.symlink}`);
    ok(r.exists[0] === 409 && r.exists[1] === 'skill.exists', `create over an existing skill: ${r.exists}`);
    const originStatus = await new Promise((resolve) => {
      const u = new URL(URL0);
      const q = http.request({ host: u.hostname, port: u.port, path: '/api/skill/save', method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://evil.example', 'X-Inkwatch-Token': token } }, (res) => resolve(res.statusCode));
      q.end(JSON.stringify({ session: SID.main, id: 'p0/api-conventions', content: 'x' }));
    });
    ok(originStatus === 403 && !fs.readFileSync(file, 'utf8').startsWith('x'), `Origin from another site refused (${originStatus})`);
    await ctx.close();
  }

  // ---------------- context: fill level, compactions, handovers ----------------
  {
    const { ctx, p, errors, external } = await page(1440);
    await pick(p, SID.main);
    await p.click('#tabContext');
    await p.waitForSelector('#ctxMain .ctx-meter', { timeout: 5000 });
    const main = await p.locator('#ctxMain').textContent();
    ok(/36%/.test(main) && /71K of 200K tokens/.test(main), `main conversation: share and size of the last request ("${main.trim().slice(0, 60)}…")`);
    ok(/200K is assumed/.test(main) && /peak\s*150K\s*\(75%\)/.test(main), 'says the window is assumed, and shows the peak');
    ok(/plenty of room/.test(await p.locator('#ctxSum').textContent()) && /1 compaction/.test(await p.locator('#ctxSum').textContent()) && /1 handover/.test(await p.locator('#ctxSum').textContent()), 'header: level in words, compactions and handovers');
    ok(await p.locator('#ctxChart .line').count() === 1 && await p.locator('#ctxChart .cut').count() === 1, 'chart: one line and the compaction mark');
    await p.locator('#ctxChart').hover();
    ok(/tokens/.test(await p.locator('#ctxTip').textContent()), 'chart: hovering shows the time and size of the nearest sample');
    const comp = p.locator('#ctxComp .ctx-item');
    ok(await comp.count() === 1 && /automatic/.test(await comp.textContent()) && /168K → 21K tokens/.test(await comp.textContent()), 'compaction: trigger and size before → after');
    await comp.locator('summary').click();
    ok((await comp.locator('pre').textContent()) === CTX.summary, 'compaction: the summary that was kept can be read');
    const hand = p.locator('#ctxHand .ctx-item');
    const text = await hand.textContent();
    ok(await hand.count() === 1 && /squad-qa/.test(text) && /Test the banner/.test(text) && /finished/.test(text), 'handover: agent type, description and state');
    ok(/sender at 64K \(32%\)/.test(text) && /agent peaked at 180K \(90%\)/.test(text), 'handover: how full the sender and the agent were');
    ok(/compacted its own context 1 time/.test(text) && /reached 90% of its window/.test(text), 'handover: warns that the agent compacted and got close to full');
    await hand.locator('summary', { hasText: 'What was sent' }).click();
    const sent = await hand.locator('details', { hasText: 'What was sent' }).locator('pre').textContent();
    ok(sent.startsWith('Review web/src/cart.ts') && !sent.includes('SECRET-HANDOVER-TOKEN'), 'handover: the prompt is shown with secrets redacted');
    await hand.locator('summary', { hasText: 'What came back' }).click();
    ok((await hand.locator('details', { hasText: 'What came back' }).locator('pre').textContent()) === CTX.report, 'handover: the report that came back');
    if (OUT) await p.screenshot({ path: path.join(OUT, `e2e-context-${ENGINE}.png`), fullPage: true });
    await pick(p, SID.rejected);
    await p.waitForFunction(() => !document.querySelector('#ctxNone').hidden);
    ok(/No transcript found/.test(await p.locator('#ctxNone').textContent()), 'a session without a transcript says so instead of showing zeros');
    ok(errors.length === 0 && external.length === 0, `context: no console errors, nothing leaves the machine${errors.length ? ': ' + errors.join(' | ') : ''}`);
    await ctx.close();
  }

  // ---------------- widths and themes ----------------
  for (const [w, scheme] of [[1440, 'dark'], [1280, 'light'], [390, 'light']]) {
    const { ctx, p, errors } = await page(w, scheme);
    await pick(p, SID.main);
    await p.locator('#tree .file[data-path$="/FreeShippingBanner.tsx"]').click();
    await p.waitForSelector('#diffBody .diff', { timeout: 5000 });
    if (OUT) await p.screenshot({ path: path.join(OUT, `e2e-live-${w}-${scheme}-${ENGINE}.png`), fullPage: w === 390 });
    ok(!(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)), `${w}px ${scheme}: no horizontal scroll (live)`);
    await p.click('#tabSetup');
    await p.waitForSelector('#skillsList .skill');
    ok(!(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)), `${w}px ${scheme}: no horizontal scroll (setup)`);
    await p.click('#tabContext');
    await p.waitForSelector('#ctxHand .ctx-item');
    if (OUT) await p.screenshot({ path: path.join(OUT, `e2e-context-${w}-${scheme}-${ENGINE}.png`), fullPage: true });
    ok(!(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)), `${w}px ${scheme}: no horizontal scroll (context)`);
    ok(errors.length === 0, `${w}px ${scheme}: no console errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
    await ctx.close();
  }
} finally {
  await browser.close();
  srv.proc.kill();
  ws.cleanup();
}
process.exit(finish());

// End-to-end test of plan vs execution, the "why" lines and skill references, against the scripted
// demo-shop session (test/fixture.mjs).
//   node test/features.mjs [chromium|webkit] [screenshot-folder]
import fs from 'node:fs';
import path from 'node:path';
import { playwright, launchOpts, workspace, writeDemoLog, startServer, checker, SID } from './fixture.mjs';

const ENGINE = process.argv[2] || 'chromium';
const OUT = process.argv[3] || '';
const { ok, finish } = checker(ENGINE);
const pw = await playwright();
const ws = workspace('iw-features-');
writeDemoLog(ws);
const srv = await startServer(ws, { port: 4782 });
const browser = await pw[ENGINE].launch(launchOpts(ENGINE));
async function open(width = 1440) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-US' });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(String(e)));
  p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await p.goto(srv.base);
  await p.waitForSelector('#conn.on', { timeout: 8000 });
  return { ctx, p, errors };
}
// wide live tab: the side list is the session picker; elsewhere the select in the header
const pick = async (p, sid) => { if (await p.locator('#session').isVisible()) await p.selectOption('#session', sid); else await p.click(`#bdSess button[data-sid="${sid}"]`); await p.waitForTimeout(700); };

try {
  {
    const { ctx, p, errors } = await open();
    // ---------- skill: references, cited, warning, why ----------
    await pick(p, SID.main);
    await p.waitForSelector('#timeline .badge.b-ref', { timeout: 5000 });
    const refRows = p.locator('#timeline .row', { has: p.locator('.badge.b-ref', { hasText: 'skill reference api-conventions' }) });
    const refText = (await refRows.allTextContents()).join(' ');
    ok(await refRows.count() === 2 && /references\/errors\.md/.test(refText) && /references\/pagination\.md/.test(refText), 'errors.md and pagination.md tagged "skill reference api-conventions"');
    const cited = p.locator('#timeline .row', { has: p.locator('.badge.b-ref', { hasText: 'cited by skill api-conventions' }) });
    ok(await cited.count() === 1 && /docs\/style\.md/.test(await cited.textContent()), 'docs/style.md: "cited by skill api-conventions"');
    ok(await p.locator('#timeline .row', { hasText: 'api/src/orders.ts' }).locator('.badge.b-ref').count() === 0, 'orders.ts (not cited) has no tag');
    const warn = await p.locator('#skillWarns:not([hidden]) .badge.b-warn').allTextContents();
    ok(warn.length === 1 && /skill api-conventions cites references\/naming\.md, but it was not opened/.test(warn[0]), `Now card warns: "${warn[0]}"`);
    const whys = p.locator('#timeline .row .why:not(.same)');
    ok(await whys.count() >= 8, `why lines (${await whys.count()}): "${(await whys.first().textContent()).slice(0, 70)}…"`);
    ok(await p.locator('#timeline .row', { hasText: 'FreeShippingBanner.tsx' }).locator('.why', { hasText: 'Creating the banner component' }).count() === 1, 'the why sits under its own action');
    ok(await p.locator('#timeline .row .why').first().evaluate((el) => getComputedStyle(el).fontStyle === 'italic'), 'why in italics');
    await p.click('#fWhy'); await p.waitForTimeout(150);
    ok(await p.locator('#timeline .row .why').count() === 0 && await p.locator('#fWhy').getAttribute('aria-pressed') === 'false', '"show whys" turns off');
    await p.click('#fWhy'); await p.waitForSelector('#timeline .row .why', { timeout: 5000 });
    // ---------- the diff of an edited file says why, right above the line each edit changed ----------
    await p.locator('#timeline .row[data-path$="web/src/cart.ts"]', { hasText: 'single source of truth' }).click();
    await p.waitForSelector('#diffBody .why-ln', { timeout: 5000 });
    const inl = p.locator('#diffBody .why-ln');
    const after = (i) => inl.nth(i).evaluate((el) => el.nextElementSibling.textContent);
    ok(await inl.count() === 2 && /single source of truth/.test(await inl.nth(0).textContent()) && /Fixing freeShippingGap/.test(await inl.nth(1).textContent()), `diff: one reason per edit of cart.ts, inside the diff (${await inl.count()})`);
    ok(/^\s*10\s*\+\s*$/.test(await after(0)), `first reason sits above line 10, the first appended line ("${await after(0)}")`);
    ok(/const total = cartTotal\(items\)/.test(await after(1)), 'second reason sits above the line the fix changed');
    ok(await p.locator('#diffWhy').isHidden(), 'reasons placed in the diff are not repeated above it');
    ok(!(await p.locator('#diffBody').evaluate((el) => el.scrollWidth > el.clientWidth + 1 && el.querySelector('.why-ln').scrollWidth > el.querySelector('.ln').scrollWidth)), 'a reason does not widen the diff');
    // an edit whose position is unknown (no patch in the transcript): reason listed above the diff
    await p.locator('#timeline .row[data-path$="web/src/App.tsx"]', { hasText: 'Showing the banner' }).click();
    await p.waitForSelector('#diffWhy:not([hidden]) li', { timeout: 5000 });
    await p.locator('#diffBody .ln.add', { hasText: 'FreeShippingBanner' }).first().waitFor({ timeout: 5000 });
    const dw =await p.locator('#diffWhy li').allTextContents();
    ok(dw.length === 1 && /Showing the banner/.test(dw[0]) && await p.locator('#diffBody .why-ln').count() === 0, 'position unknown: the reason is listed above the diff');
    ok(/Why this file changed/i.test(await p.locator('#diffWhy h3').textContent()), 'diff panel: reasons titled');
    await p.click('#viewTabs [data-view="content"]'); await p.waitForTimeout(150);
    ok(await p.locator('#diffWhy').isHidden(), 'reasons only on the diff view, not on the content view');
    await p.click('#diffClose'); await p.waitForTimeout(150);
    if (OUT) await p.screenshot({ path: path.join(OUT, `features-skill-${ENGINE}.png`) });

    // ---------- approved plan ----------
    await p.waitForSelector('#planCard:not([hidden])', { timeout: 5000 });
    ok(/^presented at /.test(await p.locator('#planWhen').textContent()), `"${await p.locator('#planWhen').textContent()}"`);
    ok(/approved at /.test(await p.locator('#planState').textContent()), `state: "${await p.locator('#planState').textContent()}"`);
    ok(await p.locator('#planBody h1, #planBody h2').count() >= 1 && /FreeShippingBanner/.test(await p.locator('#planBody').textContent()), 'plan rendered as Markdown');
    await p.locator('#planSummary').click(); await p.waitForTimeout(100);
    ok(!(await p.locator('#planBody').isVisible()), 'plan collapses');
    await p.locator('#planSummary').click(); await p.waitForTimeout(100);
    await p.waitForSelector('#planCmp li', { timeout: 5000 });
    ok(/heuristic/.test(await p.locator('#planCmp').textContent()), 'plan vs execution marked as heuristic');
    ok(await p.locator('#planCmp li', { hasText: 'web/src/FreeShippingBanner.tsx' }).filter({ hasText: 'created' }).count() === 1, 'FreeShippingBanner.tsx: created');
    ok(await p.locator('#planCmp li', { hasText: 'web/src/App.tsx' }).filter({ hasText: 'edited' }).count() === 1, 'App.tsx: edited');
    ok(await p.locator('#planCmp li', { hasText: 'git diff --stat' }).filter({ hasText: 'ran' }).count() === 1, 'git diff --stat: ran');
    ok(await p.locator('#planCmp li', { hasText: 'npm test' }).filter({ hasText: 'ran' }).count() === 1, 'npm test: ran (as "cd web && npm test")');
    if (OUT) await p.locator('#planCard').screenshot({ path: path.join(OUT, `features-plan-${ENGINE}.png`) });

    // ---------- task + skill: warning on the task chip ----------
    await pick(p, SID.skillTask);
    await p.waitForSelector('#bdTasks .bd-card .badge.b-warn', { timeout: 5000 });
    const tw = await p.locator('#bdTasks .bd-card .badge.b-warn').allTextContents();
    ok(['pagination.md', 'naming.md', 'style.md'].every((f) => tw.some((x) => x.includes(f))) && !tw.some((x) => x.includes('errors.md')), `task chip lists the references not opened (${tw.length})`);

    // ---------- rejected plan ----------
    await pick(p, SID.rejected);
    await p.waitForSelector('#planCard:not([hidden])', { timeout: 5000 });
    ok(/not approved/.test(await p.locator('#planState').textContent()), 'declined plan: "not approved"');

    // ---------- plan with HTML: escaped, waiting, transcript outside refused ----------
    await pick(p, SID.xss);
    await p.waitForSelector('#planCard:not([hidden])', { timeout: 5000 });
    ok(/waiting for your answer/.test(await p.locator('#planState').textContent()), 'plan with no answer and no Stop: "waiting for your answer"');
    ok(await p.evaluate(() => !window.__pwned && !document.querySelector('#planBody img, #planBody script, #planBody b')), 'plan HTML is escaped');
    const syn = await p.evaluate(async (sid) => (await fetch(`/api/insights?session=${sid}&why=1`)).json(), SID.xss);
    ok(syn.whyStatus === 'no-transcript' && !JSON.stringify(syn).includes('MUST-NOT-APPEAR'), `transcript outside the Claude folder is refused (${syn.whyStatus})`);
    ok((await p.evaluate(async () => (await fetch('/api/insights?session=nope')).status)) === 404, 'unknown session: 404');

    await pick(p, SID.main);
    await p.click('#tabSetup');
    await p.waitForSelector('#memory .mem-hint', { timeout: 5000 });
    ok(/does not show up as a read/.test(await p.locator('#memory .mem-hint').textContent()), 'Setup explains that CLAUDE.md/AGENTS.md are not shown as reads');
    ok(errors.filter((e) => !/404/.test(e)).length === 0, `no console errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
    await ctx.close();
  }
  {
    const { ctx, p, errors } = await open(390);
    await pick(p, SID.main);
    await p.waitForSelector('#planCard:not([hidden]) #planCmp li', { timeout: 5000 });
    await p.waitForSelector('#skillWarns:not([hidden])', { timeout: 5000 });
    ok(!(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)), '390px: no horizontal scroll with plan, warnings and whys');
    if (OUT) await p.screenshot({ path: path.join(OUT, `features-390-${ENGINE}.png`), fullPage: true });
    ok(errors.length === 0, `390px: no console errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
    await ctx.close();
  }
  {
    // ---------- live tab: session list, task columns, live agents ----------
    const { ctx, p, errors } = await open();
    await pick(p, SID.main);
    await p.waitForSelector('#bdTasks .bd-col', { timeout: 5000 });
    const heads = (await p.locator('#bdTasks .bd-col h3').allTextContents()).map((t) => t.replace(/\d+$/, '').trim());
    ok(heads.join('|') === 'Pending|In progress|Done', `three task columns: ${heads.join(', ')}`);
    const perCol = await p.locator('#bdTasks .bd-col').evaluateAll((els) => els.map((el) => el.querySelectorAll('.bd-card').length));
    ok(perCol.reduce((a, b) => a + b, 0) === 5, `the 5 tasks are on the board (${perCol.join(' / ')})`);
    ok(/^\d\/5$/.test(await p.locator('#bdTaskCount').textContent()), `progress in the card head: ${await p.locator('#bdTaskCount').textContent()}`);
    ok(await p.locator('#bdSess button').count() === Object.keys(SID).length, 'every session is in the side list');
    ok(await p.locator('#bdSess button[aria-current="true"]').count() === 1, 'the session on display is marked');
    await p.waitForSelector('#bdAgents .ctx-item', { timeout: 5000 });
    const agent = await p.locator('#bdAgents .ctx-item').first().innerText();
    ok(/squad-qa/.test(agent) && /Test the banner/.test(agent) && /finished/.test(agent) && /Read/.test(agent), `agent listed with type, description, state and last tool: ${agent.replace(/\s+/g, ' ').slice(0, 90)}`);
    ok(await p.locator('#bdAsksCard').isHidden() && /--answer/.test(await p.locator('#bdHint').textContent()), 'no permission requests, and the hint says how to turn answering on');
    // a task moves column live, without a reload
    const before = perCol.join('/');
    const moved = { ts: new Date().toISOString(), sid: SID.main, ev: 'PostToolUse', tool: 'TodoWrite', tid: 'board-move', ok: true, cwd: ws.SHOP, proj: ws.SHOP, todos: ['a', 'b', 'c', 'd', 'e'].map((t, i) => ({ t, s: i < 2 ? 'completed' : i === 2 ? 'in_progress' : 'pending', a: 'Doing c' })) };
    fs.appendFileSync(ws.LOG, JSON.stringify(moved) + '\n');
    await p.waitForFunction(() => document.querySelector('#bdTaskCount').textContent === '2/5', null, { timeout: 5000 });
    const after = await p.locator('#bdTasks .bd-col').evaluateAll((els) => els.map((el) => el.querySelectorAll('.bd-card').length));
    ok(after.join('/') === '2/1/2' && /Doing c/.test(await p.locator('#bdTasks .bd-col.in_progress').innerText()), `cards moved live (${before} -> ${after.join('/')})`);
    // side list switches the session; a session without tasks or agents explains itself
    await p.click(`#bdSess button[data-sid="${SID.xss}"]`);
    await p.waitForFunction(() => !document.querySelector('#bdTasks .bd-col'), null, { timeout: 5000 });
    ok(await p.inputValue('#session') === SID.xss, 'clicking a session in the side list selects it');
    ok(/No task list in this session/.test(await p.locator('#bdTasks').innerText()), 'empty state for tasks');
    await p.waitForFunction(() => /transcript|subagents/.test(document.querySelector('#bdAgents').textContent), null, { timeout: 5000 });
    ok(await p.locator('#bdAgents .ctx-item').count() === 0, `empty state for agents: ${(await p.locator('#bdAgents').innerText()).trim()}`);
    ok((await p.evaluate(async () => (await fetch('/api/agents?session=nope')).status)) === 404, '/api/agents: unknown session is 404');
    await p.selectOption('#lang', 'pt-BR');
    await p.waitForFunction(() => /Sessões/.test(document.querySelector('#liveSide').textContent), null, { timeout: 5000 });
    ok(/Tarefas/.test(await p.locator('#bdTasksCard').innerText()) && /Agentes/.test(await p.locator('#bdAgentsCard').innerText()), 'sessions, tasks and agents are translated (pt-BR)');
    ok(await p.locator('#sessionField').isHidden(), 'wide live tab: the side list replaces the session picker');
    await p.click('#tabContext');
    ok(await p.locator('#sessionField').isVisible(), 'other tabs keep the session picker');
    if (OUT) await p.screenshot({ path: path.join(OUT, `board-${ENGINE}.png`), fullPage: true });
    ok(errors.filter((e) => !/404/.test(e)).length === 0, `board: no console errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
    await ctx.close();
  }
  {
    const { ctx, p, errors } = await open(390);
    await pick(p, SID.main);
    await p.waitForSelector('#bdTasks .bd-col', { timeout: 5000 });
    await p.waitForSelector('#bdAgents .ctx-item', { timeout: 5000 });
    ok(!(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)), '390px: the board has no horizontal scroll');
    ok(await p.locator('#liveSide').isHidden() && await p.locator('#sessionField').isVisible(), '390px: the session picker stays, the side list is hidden');
    const tops = await p.locator('#bdTasks .bd-col').evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
    ok(tops[0] < tops[1] && tops[1] < tops[2], '390px: the three columns stack');
    if (OUT) await p.screenshot({ path: path.join(OUT, `board-390-${ENGINE}.png`), fullPage: true });
    ok(errors.length === 0, `390px board: no console errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
    await ctx.close();
  }
} finally {
  await browser.close();
  srv.proc.kill();
  ws.cleanup();
}
process.exit(finish());

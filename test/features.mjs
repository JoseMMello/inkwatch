// End-to-end test of plan vs execution, the "why" lines and skill references, against the scripted
// demo-shop session (test/fixture.mjs).
//   node test/features.mjs [chromium|webkit] [screenshot-folder]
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
const pick = async (p, sid) => { await p.selectOption('#session', sid); await p.waitForTimeout(700); };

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
    await p.waitForSelector('#task .todos li .badge.b-warn', { timeout: 5000 });
    const tw = await p.locator('#task .todos li .badge.b-warn').allTextContents();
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
} finally {
  await browser.close();
  srv.proc.kill();
  ws.cleanup();
}
process.exit(finish());

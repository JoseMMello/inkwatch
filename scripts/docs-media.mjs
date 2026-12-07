#!/usr/bin/env node
// Regenerates the README media from examples/demo-shop and the scripted session in test/fixture.mjs
// (fictional data only): docs/screenshots/*.png and docs/demo.gif. Needs playwright-core (dev
// dependency) and ffmpeg on the PATH.   node scripts/docs-media.mjs
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { playwright, launchOpts, workspace, writeDemoLog, prepareLive, playStep, startServer, REPO, SID } from '../test/fixture.mjs';

const OUT = path.join(REPO, 'docs', 'screenshots');
const FRAMES = path.join(REPO, 'test-output', 'frames');
fs.mkdirSync(OUT, { recursive: true });
fs.rmSync(FRAMES, { recursive: true, force: true });
fs.mkdirSync(FRAMES, { recursive: true });
const pw = await playwright();
const browser = await pw.chromium.launch(launchOpts('chromium'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// 8-bit palette PNG (like pngquant), via ffmpeg: much smaller, visually the same for this UI.
function quantize(file) {
  const tmp = file.replace(/\.png$/, '.q.png');
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', file, '-vf', 'split[a][b];[a]palettegen=max_colors=256:stats_mode=full[p];[b][p]paletteuse=dither=sierra2_4a', tmp]);
  if (fs.statSync(tmp).size < fs.statSync(file).size) fs.renameSync(tmp, file); else fs.rmSync(tmp);
}
async function page(base, { width = 1280, height = 820, scheme = 'light', locale = 'en-US' } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: scheme, deviceScaleFactor: 1, locale });
  const p = await ctx.newPage();
  await p.goto(base);
  await p.waitForSelector('#conn.on', { timeout: 8000 });
  await sleep(500);
  return { ctx, p };
}
const shot = async (target, name, opts = {}) => { const f = path.join(OUT, name); await target.screenshot({ path: f, ...opts }); quantize(f); console.log('wrote', path.relative(REPO, f), Math.round(fs.statSync(f).size / 1024) + ' KB'); };

// ---------- static screenshots ----------
{
  const ws = workspace('', '/tmp/inkwatch-demo');
  writeDemoLog(ws);
  const srv = await startServer(ws, { port: 4811 });
  try {
    // live: Now card + timeline with why lines
    let { ctx, p } = await page(srv.base, { height: 900 });
    await p.addStyleTag({ content: '#planCard, #where { display: none !important; }' });
    await sleep(200);
    await shot(p, 'live.png');
    // skill references + "not opened" warning: Now card and the rows around the skill
    await p.setViewportSize({ width: 1280, height: 1060 });
    await p.evaluate(() => {
      window.scrollTo(0, 0);
      const body = document.querySelector('#timelinePanel .body');
      const row = [...document.querySelectorAll('#timeline .row')].find((x) => x.querySelector('.b-ref'));
      body.scrollTop = row.offsetTop - 70;
    });
    await sleep(200);
    await shot(p, 'skill-references.png');
    await ctx.close();
    // file viewer + diff
    ({ ctx, p } = await page(srv.base, { height: 820 }));
    await p.addStyleTag({ content: '#where, #now, #planCard { display: none !important; }' });
    await p.click('#tree .file[data-path$="/web/src/cart.ts"]');
    await p.waitForFunction(() => /FREE_SHIPPING_CENTS/.test(document.querySelector('#diffBody').textContent));
    await sleep(300);
    await shot(p, 'diff.png');
    await ctx.close();
    // plan vs execution
    ({ ctx, p } = await page(srv.base, { width: 1100, height: 1400 }));
    await p.waitForSelector('#planCmp li');
    await sleep(300);
    await shot(p.locator('#planCard'), 'plan.png');
    await ctx.close();
    // map with the session path
    ({ ctx, p } = await page(srv.base, { height: 860 }));
    await p.click('#tabMap');
    await p.waitForSelector('#mapSvg .node.lit');
    if ((await p.locator('#mapTrail').getAttribute('aria-pressed')) !== 'true') await p.click('#mapTrail');
    await p.click('#mapSvg .node[data-id="api"]');
    await p.waitForSelector('#mapAgentsBody h1');
    await sleep(500);
    await shot(p, 'map.png');
    await ctx.close();
    // setup with starter skills
    ({ ctx, p } = await page(srv.base, { height: 1000 }));
    await p.click('#tabSetup');
    await p.waitForSelector('#skillsList .skill');
    await p.click('#showSugs');
    await sleep(400);
    await shot(p, 'setup.png');
    await ctx.close();
    // dark mode showcase
    ({ ctx, p } = await page(srv.base, { scheme: 'dark', height: 860 }));
    await p.click('#tree .file[data-path$="/FreeShippingBanner.tsx"]');
    await p.waitForSelector('#diffBody .diff');
    await sleep(400);
    await shot(p, 'live-dark.png');
    await ctx.close();
    // Portuguese UI (for README.pt-BR)
    ({ ctx, p } = await page(srv.base, { locale: 'pt-BR', height: 900 }));
    await p.addStyleTag({ content: '#planCard { display: none !important; }' });
    await sleep(300);
    await shot(p, 'live-pt-BR.png');
    await ctx.close();
    // tutorial: pick a session, click a file
    ({ ctx, p } = await page(srv.base, { height: 700 }));
    await shot(p, 'tutorial-session.png', { clip: { x: 0, y: 0, width: 1280, height: 330 } });
    await p.click('#tree .file[data-path$="/FreeShippingBanner.tsx"]');
    await p.waitForSelector('#diffBody .diff');
    await p.locator('#filesPanel').scrollIntoViewIfNeeded();
    await sleep(300);
    await shot(p, 'tutorial-file.png');
    await ctx.close();
  } finally { srv.proc.kill(); ws.cleanup(); }
}
// tutorial: the empty page right after starting the server
{
  const ws = workspace('', '/tmp/inkwatch-demo');
  const srv = await startServer(ws, { port: 4812 });
  try {
    const { ctx, p } = await page(srv.base, { height: 560 });
    await shot(p, 'tutorial-empty.png');
    await ctx.close();
  } finally { srv.proc.kill(); ws.cleanup(); }
}

// ---------- animated GIF of the live view ----------
{
  const ws = workspace('', '/tmp/inkwatch-demo');
  const main = prepareLive(ws);
  const srv = await startServer(ws, { port: 4813 });
  let i = 0;
  const frame = async (p) => { await p.screenshot({ path: path.join(FRAMES, `f${String(i++).padStart(4, '0')}.png`) }); };
  try {
    const { ctx, p } = await page(srv.base, { width: 1200, height: 760 });
    await p.addStyleTag({ content: '#where, #planCard { display: none !important; }' });
    for (const step of main.steps) {
      playStep(ws, step);
      await sleep(520);
      // follow the newest session as it appears
      await frame(p);
    }
    await sleep(800);
    await frame(p); await frame(p);
    await p.click('#tree .file[data-path$="/FreeShippingBanner.tsx"]');
    await p.waitForSelector('#diffBody .diff');
    await sleep(500);
    for (let k = 0; k < 4; k++) await frame(p);
    await p.click('#tree .file[data-path$="/web/src/cart.ts"]');
    await p.waitForFunction(() => /FREE_SHIPPING_CENTS/.test(document.querySelector('#diffBody').textContent));
    await sleep(500);
    for (let k = 0; k < 5; k++) await frame(p);
    await ctx.close();
  } finally { srv.proc.kill(); ws.cleanup(); }
  const gif = path.join(REPO, 'docs', 'demo.gif');
  const pal = path.join(FRAMES, 'palette.png');
  const input = ['-framerate', '2.2', '-i', path.join(FRAMES, 'f%04d.png')];
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...input, '-vf', 'palettegen=max_colors=128:stats_mode=diff', pal]);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...input, '-i', pal, '-lavfi', 'paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle', '-loop', '0', gif]);
  console.log('wrote docs/demo.gif', (fs.statSync(gif).size / 1048576).toFixed(2) + ' MB', `${i} frames`);
}
await browser.close();
fs.rmSync(path.join(REPO, 'test-output'), { recursive: true, force: true });

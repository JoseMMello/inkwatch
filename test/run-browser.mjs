// Runs every browser suite on chromium and webkit: node test/run-browser.mjs [engine...]
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const engines = process.argv.slice(2).length ? process.argv.slice(2) : ['chromium', 'webkit'];
const suites = ['e2e.mjs', 'features.mjs', 'map.mjs', 'remote.mjs'];
const results = [];
for (const engine of engines) for (const suite of suites) {
  const r = spawnSync(process.execPath, [path.join(HERE, suite), engine], { stdio: 'inherit' });
  results.push([suite, engine, r.status === 0]);
}
console.log('\n' + results.map(([s, e, ok]) => `${ok ? 'PASS' : 'FAIL'}  ${s} (${e})`).join('\n'));
process.exit(results.every((r) => r[2]) ? 0 : 1);

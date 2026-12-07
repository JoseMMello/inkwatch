// Locale checks (no dependencies): node --test test/i18n.mjs
// Every key in en.json must exist in every other locale with the same shape, every key the page uses must
// exist in en.json, and placeholders must match. The browser tests check that the UI renders in each locale.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAP_MSG } from '../lib/sysmap.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.join(HERE, '..', 'public', 'locales');
const read = (f) => JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));
const index = read('index.json');
const en = read('en.json');
const holes = (v) => [...new Set((typeof v === 'object' ? Object.values(v).join(' ') : String(v)).match(/\{\w+\}/g) || [])].sort().join(',');

test('index.json lists en and every locale file exists', () => {
  assert.ok(index.en, 'en is registered');
  for (const code of Object.keys(index)) assert.ok(fs.existsSync(path.join(DIR, `${code}.json`)), `${code}.json`);
  for (const f of fs.readdirSync(DIR)) if (f !== 'index.json') assert.ok(index[f.replace(/\.json$/, '')], `${f} is registered in index.json`);
});

for (const code of Object.keys(index).filter((c) => c !== 'en')) {
  test(`${code}.json has every key of en.json, same shape and placeholders`, () => {
    const loc = read(`${code}.json`);
    const missing = Object.keys(en).filter((k) => !(k in loc));
    assert.deepEqual(missing, [], `missing in ${code}.json`);
    for (const k of Object.keys(en)) {
      assert.equal(typeof loc[k], typeof en[k], `${k}: same type`);
      if (typeof en[k] === 'object') assert.ok(loc[k].other, `${k}: plural needs "other"`);
      if (!k.startsWith('_meta')) assert.equal(holes(loc[k]), holes(en[k]), `${k}: same {placeholders}`);
    }
    assert.deepEqual(Object.keys(loc).filter((k) => !(k in en)), [], `keys in ${code}.json that en.json does not have`);
  });
}

test('every literal key the page uses exists in en.json', () => {
  const html = fs.readFileSync(path.join(HERE, '..', 'public', 'index.html'), 'utf8');
  const used = new Set();
  for (const m of html.matchAll(/data-i18n(?:-title|-aria|-ph)?="([^"]+)"/g)) used.add(m[1]);
  for (const m of html.matchAll(/\b(?:t|th|empty|emptyP|none|col)\('([a-zA-Z][\w.-]*)'/g)) used.add(m[1]);
  const missing = [...used].filter((k) => !(k in en) && /\./.test(k) && !k.endsWith('.'));
  assert.deepEqual(missing, []);
  assert.ok(used.size > 150, `found ${used.size} keys`);
});

test('every map validation code has a translation', () => {
  for (const code of Object.keys(MAP_MSG)) assert.ok(`maperr.${code}` in en, code);
});

test('every server error code has a translation', () => {
  const src = ['server.mjs', 'lib/setup.mjs', 'lib/sysmap.mjs'].map((f) => fs.readFileSync(path.join(HERE, '..', f), 'utf8')).join('\n');
  const codes = new Set();
  for (const m of src.matchAll(/\bE\('([\w.]+)'/g)) codes.add(m[1]);
  for (const m of src.matchAll(/\bM\('\w+', '([\w.]+)'/g)) codes.add(m[1]);
  for (const m of src.matchAll(/Refused\([^;]*?, \d{3}, '([\w.]+)'/g)) codes.add(m[1]);
  for (const m of src.matchAll(/code: '([\w.]+)'/g)) codes.add(m[1]);
  codes.delete('server.error');
  assert.ok(codes.size > 30, `found ${codes.size} codes`);
  assert.deepEqual([...codes].filter((c) => !(`srv.${c}` in en)), []);
});

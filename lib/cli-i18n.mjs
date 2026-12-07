// CLI language: English by default, Brazilian Portuguese when the locale starts with "pt"
// (INKWATCH_LANG, or the old AGENT_WATCH_LANG, overrides LC_ALL / LC_MESSAGES / LANG). The browser UI has its own locale files.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const env = process.env;
export const CLI_LANG = /^pt/i.test(env.INKWATCH_LANG || env.AGENT_WATCH_LANG || env.LC_ALL || env.LC_MESSAGES || env.LANG || '') ? 'pt-BR' : 'en';
/** Pick the English or the Portuguese variant of a CLI message. */
export const tr = (en, pt) => (CLI_LANG === 'pt-BR' ? pt : en);

// Display name lives in brand.json so the project can be renamed in one place (scripts/rename.mjs).
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let brand = { name: 'inkwatch', tagline: '' };
try { brand = { ...brand, ...JSON.parse(fs.readFileSync(path.join(ROOT, 'brand.json'), 'utf8')) }; } catch {}
export const BRAND = brand;

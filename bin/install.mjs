#!/usr/bin/env node
// `inkwatch-install [--project <folder>]`: runs install.sh from the package folder (works through npm's bin symlinks).
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const r = spawnSync('bash', [path.join(root, 'install.sh'), ...process.argv.slice(2)], { stdio: 'inherit' });
process.exit(r.status ?? 1);

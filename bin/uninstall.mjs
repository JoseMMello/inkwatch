#!/usr/bin/env node
// `inkwatch-uninstall [--project <folder>]`: runs uninstall.sh from the package folder.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const r = spawnSync('bash', [path.join(root, 'uninstall.sh'), ...process.argv.slice(2)], { stdio: 'inherit' });
process.exit(r.status ?? 1);

#!/usr/bin/env node
// Merges/removes inkwatch's entries in a Claude Code settings.json without touching anything else.
//   node lib/settings.mjs add    <settings.json> <hook command>
//   node lib/settings.mjs remove <settings.json>
// Recognises its own entries by a marker in the command (MARKS), including the pre-rename
// "agent-watch" ones, so `add` upgrades them and `remove` cleans them up. Idempotent.
import fs from 'node:fs';
import path from 'node:path';
import { tr } from './cli-i18n.mjs';

// install.sh ends the command with the shell comment "# inkwatch".
const MARKS = ['# inkwatch', '.inkwatch/hook.mjs', '# agent-watch', '.agent-watch/hook.mjs'];
// Registered events (names checked against the official hooks docs).
// Tool events accept a matcher; the others ignore the field, so we leave it out.
const EVENTS = [
  ['SessionStart', null],
  ['UserPromptSubmit', null],
  ['PreToolUse', '*'],
  ['PostToolUse', '*'],
  ['PostToolUseFailure', '*'],
  ['Notification', null],
  // Logged like the others. With the server on --answer the hook also waits here for the board's
  // Allow / Deny, so this entry gets a long timeout (a little over the 5 minutes a request is held).
  ['PermissionRequest', '*', 330],
  ['SubagentStart', null],
  ['Stop', null],
  ['SubagentStop', null],
  ['SessionEnd', null],
];

const [, , action, file, command] = process.argv;
if (!['add', 'remove'].includes(action) || !file || (action === 'add' && !command)) {
  console.error(tr('usage: settings.mjs add <settings.json> <command> | remove <settings.json>', 'uso: settings.mjs add <settings.json> <comando> | remove <settings.json>'));
  process.exit(2);
}

let settings = {};
let existed = false;
if (fs.existsSync(file)) {
  existed = true;
  const raw = fs.readFileSync(file, 'utf8');
  if (raw.trim()) {
    try { settings = JSON.parse(raw); } catch (e) {
      console.error(tr(`ERROR: ${file} is not valid JSON (${e.message}). Nothing was changed.`, `ERRO: ${file} não é JSON válido (${e.message}). Nada foi alterado.`));
      process.exit(1);
    }
  }
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    console.error(tr(`ERROR: ${file} does not contain a JSON object. Nothing was changed.`, `ERRO: ${file} não contém um objeto JSON. Nada foi alterado.`));
    process.exit(1);
  }
}
const before = JSON.stringify(settings);
const isOurs = (h) => h && typeof h.command === 'string' && MARKS.some((m) => h.command.includes(m));

const changes = [];
if (action === 'add') {
  settings.hooks = settings.hooks && typeof settings.hooks === 'object' ? settings.hooks : {};
  for (const [ev, matcher, timeout = 5] of EVENTS) {
    const list = Array.isArray(settings.hooks[ev]) ? settings.hooks[ev] : (settings.hooks[ev] = []);
    const hook = { type: 'command', command, timeout };
    let found = false;
    for (const group of list) {
      if (!group || !Array.isArray(group.hooks)) continue;
      for (let i = 0; i < group.hooks.length; i++) {
        if (isOurs(group.hooks[i])) {
          if (found) { group.hooks.splice(i--, 1); continue; } // old duplicate
          found = true;
          if (group.hooks[i].command !== command || group.hooks[i].timeout !== timeout) {
            group.hooks[i] = hook;
            changes.push(tr(`  ~ ${ev}: command updated`, `  ~ ${ev}: comando atualizado`));
          }
        }
      }
    }
    if (!found) {
      list.push(matcher ? { matcher, hooks: [hook] } : { hooks: [hook] });
      changes.push(`  + ${ev}${matcher ? ` (matcher "${matcher}")` : ''}`);
    }
    // drop groups left empty
    settings.hooks[ev] = list.filter((g) => !g || !Array.isArray(g.hooks) || g.hooks.length);
  }
} else {
  if (settings.hooks && typeof settings.hooks === 'object') {
    for (const ev of Object.keys(settings.hooks)) {
      const list = settings.hooks[ev];
      if (!Array.isArray(list)) continue;
      for (const group of list) {
        if (!group || !Array.isArray(group.hooks)) continue;
        const n = group.hooks.length;
        group.hooks = group.hooks.filter((h) => !isOurs(h));
        if (group.hooks.length !== n) changes.push(`  - ${ev}`);
      }
      settings.hooks[ev] = list.filter((g) => !g || !Array.isArray(g.hooks) || g.hooks.length);
      if (!settings.hooks[ev].length) delete settings.hooks[ev];
    }
    if (!Object.keys(settings.hooks).length) delete settings.hooks;
  }
}

if (JSON.stringify(settings) === before) {
  console.log(action === 'add'
    ? tr(`Nothing to do: ${file} already has the inkwatch entries.`, `Nada a fazer: ${file} já tem as entradas do inkwatch.`)
    : tr(`Nothing to do: ${file} has no inkwatch entries.`, `Nada a fazer: ${file} não tem entradas do inkwatch.`));
  process.exit(0);
}

if (existed) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backup = `${file}.inkwatch-backup-${stamp}`;
  fs.copyFileSync(file, backup);
  console.log(`Backup: ${backup}`);
}
fs.mkdirSync(path.dirname(file), { recursive: true });
const tmp = `${file}.inkwatch-tmp`;
fs.writeFileSync(tmp, JSON.stringify(settings, null, 2) + '\n');
fs.renameSync(tmp, file);
console.log(action === 'add' ? tr(`Added to ${file}:`, `Adicionado em ${file}:`) : tr(`Removed from ${file}:`, `Removido de ${file}:`));
console.log(changes.join('\n'));
if (action === 'add') console.log(tr(`  command: ${command}`, `  comando: ${command}`));

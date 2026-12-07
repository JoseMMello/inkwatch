// "Setup": what makes up the Claude Code harness for a project + user scope.
// Locations checked in the official docs (code.claude.com/docs/en/skills, /sub-agents, /settings, /memory):
//   skills:      <project>/.claude/skills/<name>/SKILL.md (and parent folders up to the repo root), ~/.claude/skills/<name>/SKILL.md
//   comandos:    <project>/.claude/commands/**/*.md (legacy, still works)
//   subagents:   <project>/.claude/agents/*.md, ~/.claude/agents/*.md
//   memory:      CLAUDE.md, .claude/CLAUDE.md, CLAUDE.local.md, AGENTS.md; ~/.claude/CLAUDE.md
//   hooks:       ~/.claude/settings.json, <project>/.claude/settings.json, <project>/.claude/settings.local.json
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export const CLAUDE_HOME = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
const MAX_SKILL = 200 * 1024;
export const NAME_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

// ---------- minimal YAML frontmatter (key: value, quotes, > and | blocks) ----------
export function frontmatter(text) {
  const out = {};
  if (!text.startsWith('---')) return out;
  const end = text.indexOf('\n---', 3);
  if (end < 0) return out;
  const lines = text.slice(text.indexOf('\n') + 1, end).split('\n');
  for (let i = 0; i < lines.length; i++) {
    const m = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(lines[i]);
    if (!m) continue;
    let [, k, v] = m;
    if (/^[>|][-+]?$/.test(v.trim())) {
      const fold = v.trim()[0] === '>';
      const buf = [];
      while (i + 1 < lines.length && (/^\s+\S/.test(lines[i + 1]) || lines[i + 1].trim() === '')) buf.push(lines[++i].trim());
      v = buf.join(fold ? ' ' : '\n').trim();
    } else {
      v = v.trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    }
    out[k] = v;
  }
  return out;
}

const readText = (p, max = MAX_SKILL) => {
  try {
    const st = fs.statSync(p);
    if (!st.isFile()) return null;
    const fd = fs.openSync(p, 'r');
    const buf = Buffer.alloc(Math.min(st.size, max));
    fs.readSync(fd, buf, 0, buf.length, 0);
    fs.closeSync(fd);
    return buf.toString('utf8');
  } catch { return null; }
};
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const real = (p) => { try { return fs.realpathSync(p); } catch { return null; } };
const inside = (child, parent) => !!child && !!parent && (child === parent || child.startsWith(parent + path.sep));

// Project skills folders: the session root and its parents up to the git repo root.
export function skillBases(root) {
  const bases = [];
  if (root) {
    // Only walks up the parent folders if a git repo is above; outside a repo, just the folder itself.
    const start = path.resolve(root);
    const chain = [];
    let dir = start, gitRoot = null;
    for (let i = 0; i < 30; i++) {
      chain.push(dir);
      if (fs.existsSync(path.join(dir, '.git'))) { gitRoot = dir; break; }
      const up = path.dirname(dir);
      if (up === dir) break;
      dir = up;
    }
    const dirs = gitRoot ? chain : [start];
    dirs.forEach((d, i) => {
      if (d === os.homedir()) return; // ~/.claude/skills is the user scope, not project
      bases.push({ scope: 'project', key: `p${i}`, dir: path.join(d, '.claude', 'skills'), owner: d });
    });
  }
  bases.push({ scope: 'user', key: 'u', dir: path.join(CLAUDE_HOME, 'skills'), owner: CLAUDE_HOME });
  return bases;
}

function listSkills(base) {
  const out = [];
  let entries = [];
  try { entries = fs.readdirSync(base.dir, { withFileTypes: true }); } catch { return out; }
  const baseReal = real(base.dir);
  for (const e of entries) {
    if (e.name.startsWith('.')) continue;
    const dir = path.join(base.dir, e.name);
    if (!isDir(dir)) continue;
    const file = path.join(dir, 'SKILL.md');
    const text = readText(file);
    if (text == null) continue;
    const fm = frontmatter(text);
    let lst = null; try { lst = fs.lstatSync(file); } catch {}
    const r = real(file);
    out.push({
      id: `${base.key}/${e.name}`,
      dir: e.name,
      name: fm.name || e.name,
      description: [fm.description, fm.when_to_use].filter(Boolean).join(' '),
      scope: base.scope,
      path: file,
      size: Buffer.byteLength(text),
      editable: !!(lst && !lst.isSymbolicLink() && inside(r, baseReal)),
      modelInvocable: !/^(true|yes|on|1)$/i.test(fm['disable-model-invocation'] || ''),
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

function listMd(dir, scope, recursive = false, prefix = '') {
  const out = [];
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (recursive && isDir(p) && !e.name.startsWith('.')) out.push(...listMd(p, scope, true, `${prefix}${e.name}:`));
    else if (e.name.endsWith('.md')) {
      const fm = frontmatter(readText(p, 16 * 1024) || '');
      out.push({ name: fm.name || prefix + e.name.replace(/\.md$/, ''), description: fm.description || '', scope });
    }
  }
  return out;
}

function memoryFile(p, label, scope) {
  const text = readText(p, 64 * 1024);
  if (text == null) return { label, scope, exists: false };
  const lines = text.split('\n');
  return { label, scope, exists: true, size: fs.statSync(p).size, lines: lines.length, head: lines.slice(0, 8).join('\n').slice(0, 700) };
}

function hooksOf(file, label, scope) {
  const raw = readText(file, 1024 * 1024);
  if (raw == null) return { label, scope, exists: false, events: [] };
  try {
    const j = JSON.parse(raw);
    const events = [];
    for (const [ev, groups] of Object.entries(j.hooks || {})) {
      if (!Array.isArray(groups)) continue;
      let total = 0, ours = 0;
      for (const g of groups) for (const h of (g && g.hooks) || []) { total++; if (/inkwatch|agent-watch/.test(String(h.command || ''))) ours++; }
      if (total) events.push({ event: ev, total, ours });
    }
    return { label, scope, exists: true, events };
  } catch { return { label, scope, exists: true, invalid: true, events: [] }; }
}

export function scan(root) {
  const bases = skillBases(root);
  const skills = bases.flatMap(listSkills);
  const proj = root ? path.resolve(root) : null;
  return {
    root: proj,
    claudeHome: CLAUDE_HOME,
    home: os.homedir(),
    skills,
    commands: proj ? listMd(path.join(proj, '.claude', 'commands'), 'project', true) : [],
    agents: [
      ...(proj ? listMd(path.join(proj, '.claude', 'agents'), 'project') : []),
      ...listMd(path.join(CLAUDE_HOME, 'agents'), 'user'),
    ],
    memory: [
      ...(proj ? [
        memoryFile(path.join(proj, 'CLAUDE.md'), 'CLAUDE.md', 'project'),
        memoryFile(path.join(proj, '.claude', 'CLAUDE.md'), '.claude/CLAUDE.md', 'project'),
        memoryFile(path.join(proj, 'CLAUDE.local.md'), 'CLAUDE.local.md', 'project'),
        memoryFile(path.join(proj, 'AGENTS.md'), 'AGENTS.md', 'project'),
      ] : []),
      memoryFile(path.join(CLAUDE_HOME, 'CLAUDE.md'), '~/.claude/CLAUDE.md', 'user'),
    ],
    hooks: [
      ...(proj ? [
        hooksOf(path.join(proj, '.claude', 'settings.json'), '.claude/settings.json', 'project'),
        hooksOf(path.join(proj, '.claude', 'settings.local.json'), '.claude/settings.local.json', 'project'),
      ] : []),
      hooksOf(path.join(CLAUDE_HOME, 'settings.json'), '~/.claude/settings.json', 'user'),
    ],
  };
}

// ---------- resolve and validate the path of a SKILL.md ----------
// `code` (+ `params`) lets the page show the message in the user's language; `message` is the English fallback.
class Refused extends Error { constructor(msg, status = 403, code = 'refused', params) { super(msg); this.status = status; this.code = code; this.params = params; } }
export { Refused };

function resolveExisting(root, id) {
  const m = /^(p\d{1,2}|u)\/([^/\\]+)$/.exec(String(id || ''));
  if (!m) throw new Refused('invalid skill id', 400, 'skill.badid');
  const [, key, dir] = m;
  if (dir === '.' || dir === '..' || dir.startsWith('.')) throw new Refused('invalid folder name', 400, 'skill.badfolder');
  const base = skillBases(root).find((b) => b.key === key);
  if (!base) throw new Refused('unknown skills folder', 404, 'skill.unknownbase');
  const baseReal = real(base.dir);
  if (!baseReal) throw new Refused('skills folder does not exist', 404, 'skill.nobase');
  const skillDir = path.join(base.dir, dir);
  const dirReal = real(skillDir);
  if (!inside(dirReal, baseReal) || dirReal === baseReal) throw new Refused('the skill folder points outside the skills folder', 403, 'skill.outside');
  const file = path.join(skillDir, 'SKILL.md');
  return { base, baseReal, skillDir, file };
}

export function readSkill(root, id) {
  const { file } = resolveExisting(root, id);
  const r = real(file);
  if (!r) throw new Refused('SKILL.md not found', 404, 'skill.notfound');
  const text = readText(file);
  if (text == null) throw new Refused('SKILL.md not found', 404, 'skill.notfound');
  let editable = true;
  try { editable = !fs.lstatSync(file).isSymbolicLink(); } catch {}
  return { id, path: file, content: text, editable };
}

function checkContent(content) {
  if (typeof content !== 'string') throw new Refused('missing content', 400, 'content.missing');
  if (Buffer.byteLength(content) > MAX_SKILL) throw new Refused('content too large (max 200 KB)', 413, 'content.toolarge');
}

function atomicWrite(file, content) {
  const tmp = `${file}.inkwatch-tmp-${process.pid}`;
  fs.writeFileSync(tmp, content, { flag: 'wx' });
  fs.renameSync(tmp, file);
}

export function saveSkill(root, id, content) {
  checkContent(content);
  const { file, baseReal } = resolveExisting(root, id);
  let lst;
  try { lst = fs.lstatSync(file); } catch { throw new Refused('SKILL.md does not exist (use "New skill")', 404, 'skill.missing'); }
  if (lst.isSymbolicLink()) throw new Refused('SKILL.md is a symbolic link: edit the original file', 403, 'skill.symlink');
  if (!lst.isFile()) throw new Refused('SKILL.md is not a file', 403, 'skill.notfile');
  if (!inside(real(file), baseReal)) throw new Refused('SKILL.md outside the skills folder', 403, 'skill.outside');
  const bak = `${file}.bak`;
  try { if (fs.lstatSync(bak).isSymbolicLink()) fs.unlinkSync(bak); } catch {}
  fs.copyFileSync(file, bak);
  atomicWrite(file, content);
  return { path: file, backup: bak };
}

export function createSkill(root, name, content) {
  checkContent(content);
  if (!root) throw new Refused('session has no project folder', 400, 'session.noroot');
  if (!NAME_RE.test(String(name || ''))) throw new Refused('invalid name: use lowercase letters, digits and hyphens (e.g. review-pr)', 400, 'skill.badname');
  const base = skillBases(root)[0]; // <session root>/.claude/skills
  if (!base || base.scope !== 'project' || base.key !== 'p0') throw new Refused('this session has no project folder of its own', 400, 'session.noroot');
  const projReal = real(base.owner);
  if (!projReal) throw new Refused('project folder does not exist', 404, 'project.missing');
  // .claude and .claude/skills may not exist; if they do, they must not point outside the project
  for (const p of [path.join(base.owner, '.claude'), base.dir]) {
    if (fs.existsSync(p) && !inside(real(p), projReal)) throw new Refused(`${p} points outside the project`, 403, 'path.outside', { path: p });
  }
  const skillDir = path.join(base.dir, name);
  if (fs.existsSync(skillDir)) throw new Refused('a skill with this name already exists', 409, 'skill.exists');
  fs.mkdirSync(skillDir, { recursive: true });
  if (!inside(real(skillDir), projReal)) throw new Refused('folder created outside the project', 403, 'path.outside', { path: skillDir });
  const file = path.join(skillDir, 'SKILL.md');
  fs.writeFileSync(file, content, { flag: 'wx' });
  return { id: `${base.key}/${name}`, path: file };
}

const MEMORY_FILES = new Set(['AGENTS.md', 'CLAUDE.md']);
export function createMemory(root, file, content) {
  checkContent(content);
  if (!root) throw new Refused('session has no project folder', 400, 'session.noroot');
  if (!MEMORY_FILES.has(file)) throw new Refused('only AGENTS.md or CLAUDE.md', 400, 'memory.badfile');
  const target = path.join(path.resolve(root), file);
  if (fs.existsSync(target)) throw new Refused(`${file} already exists; edit it in your editor`, 409, 'file.exists', { file });
  fs.writeFileSync(target, content, { flag: 'wx' });
  return { path: target };
}

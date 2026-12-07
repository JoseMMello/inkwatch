// Skill references: what the SKILL.md of a used skill cites, what was read and what was left out.
// All heuristic (SKILL.md text + paths read); Claude Code does not report "read because of the skill".
import fs from 'node:fs';
import path from 'node:path';
import { skillBases, frontmatter } from './setup.mjs';

const MAX_SKILL = 200 * 1024;
const inside = (child, parent) => !!child && !!parent && child !== parent && child.startsWith(parent + path.sep);
const realish = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };

// Paths cited in the text: markdown link targets, backtick contents and loose words that
// look like file paths (have an extension; with or without folders). URLs and anchors are excluded.
const EXT = 'md|markdown|mdx|txt|json|ya?ml|toml|csv|sh|py|m?[jt]sx?|cjs|css|html|swift|go|rs|rb|sql|xml|pdf|png|svg';
const PATH_RE = new RegExp(String.raw`(?:^|[\s(\[\`'"<*:])((?:\.{1,2}\/|~\/|\/)?(?:[\w@.+-]+\/)*[\w@+-][\w@.+-]*\.(?:${EXT}))(?=$|[\s)\]\`'">*,;:!?#]|\.(?:\s|$))`, 'gi');
export function citedPaths(text) {
  const out = new Set();
  const src = String(text || '');
  const add = (p) => {
    p = String(p || '').trim().replace(/^<|>$/g, '').replace(/[#?].*$/, '').replace(/^\.\//, '');
    if (!p || /^[a-z][a-z0-9+.-]*:/i.test(p) || p.startsWith('//')) return; // http:, mailto:, file:…
    out.add(p);
  };
  for (const m of src.matchAll(/\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)) add(m[1]);
  for (const m of src.matchAll(PATH_RE)) {
    const before = src.slice(Math.max(0, m.index - 8), m.index + 1);
    if (/[a-z]:\/\/?$|\/\/$/i.test(before)) continue; // piece of a URL
    add(m[1]);
  }
  return [...out];
}

// Only .md references (the ones SKILL.md tells to open), minus SKILL.md itself.
export function mdRefs(text) {
  return citedPaths(text).filter((p) => /\.(md|markdown|mdx)$/i.test(p) && path.basename(p).toUpperCase() !== 'SKILL.MD');
}

// Resolve a reference against the skill folder, then the project root; keep the first that exists.
export function resolveRef(ref, skillDir, root, exists = fs.existsSync) {
  const cands = [];
  if (ref.startsWith('~/')) cands.push(path.join(process.env.HOME || '', ref.slice(2)));
  else if (path.isAbsolute(ref)) cands.push(ref);
  else {
    if (skillDir) cands.push(path.resolve(skillDir, ref));
    if (root) cands.push(path.resolve(root, ref));
  }
  for (const c of cands) if (exists(c)) return { ref, abs: c, exists: true, cands };
  return { ref, abs: cands[0] || ref, exists: false, cands };
}

// Find a skill folder by name (folder or frontmatter name), in the project and the user scope.
// "plugin:name" looks up "name". Plugin skills, which live elsewhere, are not found.
export function findSkill(name, root) {
  const want = String(name || '').split(':').pop();
  if (!want || want.includes('/') || want.startsWith('.')) return null;
  for (const b of skillBases(root)) {
    const direct = path.join(b.dir, want, 'SKILL.md');
    if (fs.existsSync(direct)) return { name, dir: path.join(b.dir, want), file: direct, scope: b.scope };
  }
  for (const b of skillBases(root)) {
    let entries = [];
    try { entries = fs.readdirSync(b.dir, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const file = path.join(b.dir, e.name, 'SKILL.md');
      const text = readSkillText(file);
      if (text != null && frontmatter(text).name === want) return { name, dir: path.join(b.dir, e.name), file, scope: b.scope };
    }
  }
  return null;
}

export function readSkillText(file) {
  try {
    const st = fs.statSync(file);
    if (!st.isFile()) return null;
    const fd = fs.openSync(file, 'r');
    try { const buf = Buffer.alloc(Math.min(st.size, MAX_SKILL)); fs.readSync(fd, buf, 0, buf.length, 0); return buf.toString('utf8'); }
    finally { fs.closeSync(fd); }
  } catch { return null; }
}

// Prepare a used skill for comparisons: text, resolved refs, real folder.
export function prepareSkill({ name, ts, dir, text }, root, exists = fs.existsSync) {
  const refs = citedPaths(text).map((r) => resolveRef(r, dir, root, exists));
  const md = new Set(mdRefs(text));
  return { name, ts, dir, dirReal: dir ? realish(dir) : null, text: String(text || ''), refs, md: refs.filter((r) => md.has(r.ref)) };
}

// Tags for a read (absolute path, time) relative to the skills used BEFORE it.
//   { kind: 'ref', skill, cited }  file inside .claude/skills/<name>/ (cited: also cited in SKILL.md)
//   { kind: 'cited', skill }       file outside the folder, but cited in SKILL.md
export function tagRead(file, ts, skills, root) {
  if (!file) return [];
  const abs = path.resolve(file);
  const absReal = realish(abs);
  const out = [];
  for (const k of skills) {
    if (k.ts != null && ts != null && ts < k.ts) continue;
    if (path.basename(abs) === 'SKILL.md' && k.dirReal && path.dirname(absReal) === k.dirReal) continue; // SKILL.md itself
    const isInside = !!k.dirReal && inside(absReal, k.dirReal);
    const cited = isCited(abs, absReal, k, root);
    if (isInside) out.push({ kind: 'ref', skill: k.name, cited });
    else if (cited) out.push({ kind: 'cited', skill: k.name });
  }
  return out;
}

function isCited(abs, absReal, k, root) {
  for (const r of k.refs) for (const c of r.cands) if (c === abs || realish(c) === absReal) return true;
  // the text cites the path relative to the project, or "folder/file"
  const needles = [];
  if (root) { const rel = path.relative(path.resolve(root), abs); if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) needles.push(rel); }
  needles.push(path.basename(path.dirname(abs)) + '/' + path.basename(abs));
  return needles.some((n) => n.includes('/') && containsPath(k.text, n));
}
// "a/b.md" counts only as a whole word (not inside "xa/b.md" nor "a/b.mdx")
export function containsPath(text, needle) {
  let i = -1;
  while ((i = text.indexOf(needle, i + 1)) >= 0) {
    const before = text[i - 1] || '', after = text[i + needle.length] || '', after2 = text[i + needle.length + 1] || '';
    const okBefore = !/[\w-]/.test(before);                        // space, backtick, "(", "/", "./" …
    const okAfter = !/[\w-]/.test(after) && !(after === '.' && /\w/.test(after2)); // does not continue (".mdx", "-old")
    if (okBefore && okAfter) return true;
  }
  return false;
}

// .md references cited by the skill (that exist) which no read in the session opened.
export function missingRefs(skill, readFiles) {
  const read = new Set();
  for (const f of readFiles) { read.add(path.resolve(f)); read.add(realish(f)); }
  return skill.md.filter((r) => r.exists && !r.cands.some((c) => read.has(c) || read.has(realish(c))))
    .map((r) => ({ skill: skill.name, ref: r.ref, abs: r.abs }));
}

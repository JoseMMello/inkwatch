// "Why": the text the assistant wrote between one action and the next, taken from the session
// JSONL transcript (the same file given in transcript_path in every hook payload).
//
// Why on the server and not in the hook: the hooks docs warn that the transcript "is written
// asynchronously and may lag the in-memory conversation", so on PreToolUse the hook would not always
// see the text just emitted; and reading a growing file (hundreds of KB to several MB) on every
// tool call would slow the agent. Here reading is lazy (only when the panel asks), incremental
// (keeps the offset and resumes where it stopped) and only for the session being viewed.
//
// Format checked on real transcripts: one JSON line per block; the ones that matter have
// type "assistant" (message.content = [{type:"text"} | {type:"tool_use", id}]) or "user" (prompt
// as a string, or tool_result). isSidechain marks a subagent; isMeta, injected text (e.g. the SKILL.md).
// The rest (api-request-blob, attachment, …) is ignored.
import fs from 'node:fs';
import path from 'node:path';
import { redact } from './redact.mjs';

export const WHY_MAX = 240;
const CHUNK = 1024 * 1024;
const MAX_PER_UPDATE = 64 * 1024 * 1024; // a huge file is read over several calls
export const MAX_LINE = 4 * 1024 * 1024;       // a line larger than this is not assistant text

const inside = (child, parent) => !!child && !!parent && (child === parent || child.startsWith(parent + path.sep));
const real = (p) => { try { return fs.realpathSync(p); } catch { return null; } };

// Claude Code projects folder: ~/.claude/projects/<cwd with every non-alphanumeric char replaced by ->/<sid>.jsonl
export function projectSlug(cwd) { return String(cwd || '').replace(/[^A-Za-z0-9]/g, '-'); }
export function guessTranscript(claudeHome, cwd, sid) {
  if (!cwd || !sid || !/^[A-Za-z0-9-]{8,80}$/.test(sid)) return null;
  return path.join(claudeHome, 'projects', projectSlug(cwd), `${sid}.jsonl`);
}

// Only reads .jsonl that (after resolving symlinks) is inside the user's ~/.claude. A guessed
// path must be in ~/.claude/projects. Returns the real path or null.
export function safeTranscript(p, claudeHome, { guessed = false } = {}) {
  if (typeof p !== 'string' || !p || !p.endsWith('.jsonl') || !path.isAbsolute(p)) return null;
  const home = real(claudeHome);
  if (!home) return null;
  const r = real(p);
  if (!r || !r.endsWith('.jsonl')) return null;
  if (!inside(r, guessed ? path.join(home, 'projects') : home)) return null;
  try { if (!fs.statSync(r).isFile()) return null; } catch { return null; }
  return r;
}

export function summarize(texts, max = WHY_MAX) {
  let t = texts.join(' ').replace(/```[\s\S]*?```/g, ' ').replace(/[*_`#>]+/g, '').replace(/\s+/g, ' ').trim();
  if (!t) return '';
  t = redact(t);
  return t.length > max ? t.slice(0, max - 1).replace(/\s+\S*$/, '') + '…' : t;
}

// ---------- where each edit landed ----------
// The result of Edit/Write/MultiEdit in the transcript carries toolUseResult.structuredPatch (checked
// on real transcripts): hunks with oldStart/newStart and the lines prefixed by ' ', '+' or '-'. Only
// the numbers and the prefixes are kept, never the content.
const MAX_HUNKS = 200;
const MAX_HUNK_LINES = 20000;
const MAX_SPOT_FILES = 500;
const MAX_SPOTS_PER_FILE = 400;

// structuredPatch -> [{ o, n, ops }] (old start, new start, one char per line), or null if unusable.
export function leanPatch(patch) {
  if (!Array.isArray(patch) || patch.length > MAX_HUNKS) return null;
  const out = [];
  for (const h of patch) {
    if (!h || !Number.isInteger(h.oldStart) || !Number.isInteger(h.newStart) || !Array.isArray(h.lines) || h.lines.length > MAX_HUNK_LINES) return null;
    let ops = '';
    for (const l of h.lines) {
      const c = typeof l === 'string' ? (l[0] || ' ') : '';
      if (c === '+' || c === '-' || c === ' ') ops += c; // "\ No newline at end of file" is not a line
    }
    out.push({ o: h.oldStart, n: h.newStart, ops });
  }
  return out;
}

// Number, after the patch, of the line that had number `line` before it. A removed line maps to
// what took its place.
export function mapLine(hunks, line) {
  let shift = 0;
  for (const h of hunks) {
    if (line < h.o) break;
    let o = h.o, n = h.n;
    for (const c of h.ops) {
      if (c === '+') { n++; continue; }
      if (o === line) return n;
      o++;
      if (c === ' ') n++;
    }
    shift = n - o;
  }
  return line + shift;
}

// First changed line of a hunk, in the numbering after the patch (the hunk starts with context).
export function firstChange(h) {
  let n = h.n;
  for (const c of h.ops) { if (c !== ' ') return n; n++; }
  return h.n;
}

// Reads what was appended to state.file since the last call and hands each complete line to onLine.
// `state` keeps { file, offset, ino, partial }; onReset runs when the file was replaced or truncated
// (it must put offset back to 0). Returns false when the file cannot be read.
export function tailFile(state, onLine, onReset) {
  let st;
  try { st = fs.statSync(state.file); } catch { return false; }
  if (state.ino !== null && (st.ino !== state.ino || st.size < state.offset)) onReset();
  state.ino = st.ino;
  if (st.size <= state.offset) return true;
  const fd = fs.openSync(state.file, 'r');
  try {
    const end = Math.min(st.size, state.offset + MAX_PER_UPDATE);
    const buf = Buffer.alloc(CHUNK);
    let pending = Buffer.alloc(0); // bytes of a line still without \n (does not split a UTF-8 char)
    while (state.offset < end) {
      const n = fs.readSync(fd, buf, 0, Math.min(CHUNK, end - state.offset), state.offset);
      if (n <= 0) break;
      state.offset += n;
      let data = Buffer.concat([pending, buf.subarray(0, n)]);
      let i;
      while ((i = data.indexOf(10)) >= 0) {
        const lineBuf = data.subarray(0, i);
        data = data.subarray(i + 1);
        if (lineBuf.length) onLine(state.partial + lineBuf.toString('utf8'));
        state.partial = '';
      }
      if (data.length > MAX_LINE) { data = Buffer.alloc(0); state.partial = ''; } // giant line: discard
      pending = Buffer.from(data);
    }
    // what is left without \n is reread next time (the line is still being written)
    state.offset -= pending.length;
  } finally { fs.closeSync(fd); }
  return true;
}

// Incremental state of a transcript.
export class WhyReader {
  constructor(file) {
    this.file = file;
    this.reset();
  }
  reset() {
    this.offset = 0; this.ino = null; this.partial = '';
    this.pending = [];          // texts since the last tool
    this.lastMsg = null;        // message.id of the last tool_use (parallel calls share the same text)
    this.lastWhy = '';
    this.why = new Map();       // tool_use_id -> short text
    this.spots = new Map();     // file -> [{ tid, line }]: where each edit sits in the file as it is now
  }
  // Result of an edit: move the spots already known for the file, then add the ones of this edit.
  result(j, c) {
    const r = j.toolUseResult;
    if (!r || typeof r !== 'object' || typeof r.filePath !== 'string' || !r.filePath || !Array.isArray(r.structuredPatch)) return;
    const b = Array.isArray(c) ? c.find((x) => x && x.type === 'tool_result' && typeof x.tool_use_id === 'string') : null;
    if (!b) return;
    const hunks = leanPatch(r.structuredPatch);
    // a patch that cannot be followed makes every earlier position of the file unreliable
    if (!hunks) { this.spots.delete(r.filePath); return; }
    let list = this.spots.get(r.filePath);
    if (!list) {
      if (this.spots.size >= MAX_SPOT_FILES) return;
      this.spots.set(r.filePath, list = []);
    }
    if (!hunks.length) {
      // new file (Write that creates): one reason for the whole file, at the top
      if (r.type === 'create') { list.length = 0; list.push({ tid: b.tool_use_id, line: 1 }); }
      return;
    }
    for (const s of list) s.line = mapLine(hunks, s.line);
    for (const h of hunks) list.push({ tid: b.tool_use_id, line: firstChange(h) });
    if (list.length > MAX_SPOTS_PER_FILE) list.splice(0, list.length - MAX_SPOTS_PER_FILE);
  }
  line(l) {
    if (l.length > MAX_LINE || !(l.includes('"assistant"') || l.includes('"user"'))) return;
    let j; try { j = JSON.parse(l); } catch { return; }
    if (!j || j.isSidechain || !j.message) return;
    const c = j.message.content;
    if (j.type === 'user') {
      if (j.isMeta) return;
      this.result(j, c);
      // new user request: what is left of the previous turn does not explain the next action
      if (typeof c === 'string' || (Array.isArray(c) && c.some((b) => b && b.type === 'text'))) { this.pending = []; this.lastMsg = null; }
      return;
    }
    if (j.type !== 'assistant' || !Array.isArray(c)) return;
    for (const b of c) {
      if (!b) continue;
      if (b.type === 'text' && typeof b.text === 'string' && b.text.trim()) this.pending.push(b.text);
      else if (b.type === 'tool_use' && b.id) {
        let w = summarize(this.pending);
        if (!w && this.lastMsg && j.message.id && this.lastMsg === j.message.id) w = this.lastWhy;
        if (w) this.why.set(b.id, w);
        this.pending = []; this.lastMsg = j.message.id || null; this.lastWhy = w;
      }
    }
  }
  update() {
    return tailFile(this, (l) => this.line(l), () => this.reset());
  }
  toJSON() { return Object.fromEntries(this.why); }
  spotsJSON() { return Object.fromEntries(this.spots); }
}

// Per-file cache (one WhyReader per transcript), capped so it does not grow forever.
export class WhyCache {
  constructor(max = 50) { this.max = max; this.map = new Map(); }
  get(file) {
    let r = this.map.get(file);
    if (r) { this.map.delete(file); this.map.set(file, r); } else {
      r = new WhyReader(file);
      this.map.set(file, r);
      while (this.map.size > this.max) this.map.delete(this.map.keys().next().value);
    }
    r.update();
    return r;
  }
}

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
const MAX_LINE = 4 * 1024 * 1024;       // a line larger than this is not assistant text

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
  }
  line(l) {
    if (l.length > MAX_LINE || !(l.includes('"assistant"') || l.includes('"user"'))) return;
    let j; try { j = JSON.parse(l); } catch { return; }
    if (!j || j.isSidechain || !j.message) return;
    const c = j.message.content;
    if (j.type === 'user') {
      if (j.isMeta) return;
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
    let st;
    try { st = fs.statSync(this.file); } catch { return false; }
    if (this.ino !== null && (st.ino !== this.ino || st.size < this.offset)) this.reset();
    this.ino = st.ino;
    if (st.size <= this.offset) return true;
    const fd = fs.openSync(this.file, 'r');
    try {
      const end = Math.min(st.size, this.offset + MAX_PER_UPDATE);
      const buf = Buffer.alloc(CHUNK);
      let pending = Buffer.alloc(0); // bytes of a line still without \n (does not split a UTF-8 char)
      while (this.offset < end) {
        const n = fs.readSync(fd, buf, 0, Math.min(CHUNK, end - this.offset), this.offset);
        if (n <= 0) break;
        this.offset += n;
        let data = Buffer.concat([pending, buf.subarray(0, n)]);
        let i;
        while ((i = data.indexOf(10)) >= 0) {
          const lineBuf = data.subarray(0, i);
          data = data.subarray(i + 1);
          if (lineBuf.length) this.line(this.partial + lineBuf.toString('utf8'));
          this.partial = '';
        }
        if (data.length > MAX_LINE) { data = Buffer.alloc(0); this.partial = ''; } // giant line: discard
        pending = Buffer.from(data);
      }
      // what is left without \n is reread next time (the line is still being written)
      this.offset -= pending.length;
    } finally { fs.closeSync(fd); }
    return true;
  }
  toJSON() { return Object.fromEntries(this.why); }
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

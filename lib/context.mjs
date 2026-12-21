// "Context": how full the conversation is, when it was compacted (and what the summary kept), and
// what was handed over to each subagent and what came back. Everything is read from the session
// transcript, lazily and incrementally, like the "why" (lib/transcript.mjs).
//
// Format checked on real transcripts (Claude Code 2.1):
// - assistant lines carry message.usage; the context sent on that request is
//   input_tokens + cache_read_input_tokens + cache_creation_input_tokens. One message spans several
//   lines (one per content block) with the same message.id and the same usage.
// - a compaction is a line { type: "system", subtype: "compact_boundary", compactMetadata: { trigger,
//   preTokens, postTokens } } followed by a user line with isCompactSummary: true whose content is
//   the summary that replaced the conversation.
// - a handover is an assistant tool_use named Agent (or Task) with input { subagent_type,
//   description, prompt }; its tool_result comes in a user line whose toolUseResult has agentId and
//   status. SendMessage { to, message } continues an agent that already exists.
// - each subagent has its own transcript, <session>/subagents/agent-<id>.jsonl, with a sibling
//   agent-<id>.meta.json { agentType, description, toolUseId, model, finished }. Its first user line
//   is the prompt it received. The report it gave back is the input of its SubagentHandback tool_use
//   ({ message }); without one, the text of its last assistant message.
import fs from 'node:fs';
import path from 'node:path';
import { redact } from './redact.mjs';
import { tailFile, safeTranscript, MAX_LINE } from './transcript.mjs';

export const DEFAULT_WINDOW = 200_000;
export const LARGE_WINDOW = 1_000_000;
const MAX_POINTS = 600;        // context samples kept per transcript (halved when it fills up)
const MAX_COMPACTIONS = 100;
const MAX_HANDOVERS = 300;
const MAX_MESSAGES = 300;
const MAX_FOLLOWUPS = 20;
const MAX_SUBAGENTS = 300;
const MAX_META = 64 * 1024;
export const TEXT_MAX = { prompt: 16000, report: 16000, summary: 24000, message: 6000 };

// Redact first, then cut (cutting first could leave half a token visible). `chars` is the full size.
export function clip(text, max) {
  if (typeof text !== 'string' || !text) return { text: '', chars: 0 };
  const chars = text.length;
  const clean = redact(text.slice(0, max * 2));
  return { text: clean.length > max ? clean.slice(0, max) + '…' : clean, chars };
}

const blocksText = (c) => {
  if (typeof c === 'string') return c;
  if (!Array.isArray(c)) return '';
  return c.filter((b) => b && b.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n');
};
// One line saying what a tool call is about: the description when the agent wrote one, else the
// command, file, pattern, URL or query. Redacted and cut like everything else read from a transcript.
export function toolWhat(input) {
  if (!input || typeof input !== 'object') return '';
  for (const k of ['description', 'command', 'file_path', 'notebook_path', 'pattern', 'url', 'query', 'skill', 'subject', 'prompt']) {
    if (typeof input[k] === 'string' && input[k].trim()) return clip(input[k].replace(/\s+/g, ' ').trim(), 200).text;
  }
  return '';
}
const num = (v) => (Number.isFinite(v) && v > 0 ? v : 0);
export const usageTokens = (u) => (u && typeof u === 'object' ? num(u.input_tokens) + num(u.cache_read_input_tokens) + num(u.cache_creation_input_tokens) : 0);

// Window of the model. Claude Code does not write it in the transcript, so unless it is given
// (--context-window) it is a guess: 1M when the model id says so or the context already went past
// 200k, else 200k.
export function windowFor(model, peak, override) {
  if (Number.isFinite(override) && override > 0) return { window: override, guessed: false };
  if (/\[1m\]/i.test(String(model || ''))) return { window: LARGE_WINDOW, guessed: false };
  return { window: peak > DEFAULT_WINDOW ? LARGE_WINDOW : DEFAULT_WINDOW, guessed: true };
}

// Incremental state of one transcript. `sub: true` reads a subagent transcript (every line there is
// a sidechain line, and the prompts it received and its last answer are kept too).
export class ContextReader {
  constructor(file, { sub = false } = {}) {
    this.file = file;
    this.sub = sub;
    this.reset();
  }
  reset() {
    this.offset = 0; this.ino = null; this.partial = '';
    this.points = [];            // [ts, tokens]
    this.stride = 1; this.skip = 0;
    this.tokens = 0; this.peak = 0; this.turns = 0; this.model = null; this.lastMsg = null;
    this.first = 0; this.last = 0;
    this.compactions = [];
    this.handovers = new Map();  // tool_use_id -> handover
    this.messages = [];          // SendMessage calls
    this.prompts = [];           // sub only: what the agent was told (first = the handover)
    this.answer = '';            // sub only: text of the last assistant message
    this.answerMsg = null;
    this.handback = '';
    this.tools = 0;              // sub only: tool calls made so far
    this.lastTool = null;        // sub only: { ts, tool, what } of the newest tool call
  }
  point(ts, tokens) {
    // when the list is full, keep every other sample and from then on record one in `stride`
    if (this.skip++ % this.stride) { this.points[this.points.length - 1] = [ts, tokens]; return; }
    this.points.push([ts, tokens]);
    if (this.points.length > MAX_POINTS) { this.points = this.points.filter((_, i) => i % 2 === 0); this.stride *= 2; }
  }
  wanted(l) {
    if (l.length > MAX_LINE) return false;
    if (l.includes('"assistant"') || l.includes('compact_boundary') || l.includes('isCompactSummary')) return true;
    if (!l.includes('"user"')) return false;
    if (this.sub) return true;
    if (l.includes('"toolUseResult"')) for (const tid of this.handovers.keys()) if (l.includes(tid)) return true;
    return false;
  }
  line(l) {
    if (!this.wanted(l)) return;
    let j; try { j = JSON.parse(l); } catch { return; }
    if (!j || typeof j !== 'object' || (!this.sub && j.isSidechain)) return;
    const ts = Date.parse(j.timestamp) || 0;
    if (ts) { if (!this.first) this.first = ts; this.last = ts; }
    if (j.type === 'system') {
      if (j.subtype !== 'compact_boundary') return;
      const m = j.compactMetadata && typeof j.compactMetadata === 'object' ? j.compactMetadata : {};
      if (this.compactions.length >= MAX_COMPACTIONS) this.compactions.shift();
      this.compactions.push({ ts, trigger: typeof m.trigger === 'string' ? m.trigger.slice(0, 40) : null, pre: num(m.preTokens), post: num(m.postTokens), summary: '', chars: 0 });
      // the conversation restarts from the summary: show the drop even before the next answer
      if (num(m.postTokens)) { this.tokens = m.postTokens; this.point(ts, m.postTokens); }
      return;
    }
    const msg = j.message;
    if (!msg || typeof msg !== 'object') return;
    if (j.type === 'user') return this.user(j, msg, ts);
    if (j.type !== 'assistant' || j.isApiErrorMessage) return;
    if (typeof msg.model === 'string' && msg.model && msg.model !== '<synthetic>') this.model = msg.model.slice(0, 80);
    const fresh = !msg.id || msg.id !== this.lastMsg;
    this.lastMsg = msg.id || null;
    const tokens = usageTokens(msg.usage);
    if (tokens && fresh) {
      this.tokens = tokens; this.turns++;
      if (tokens > this.peak) this.peak = tokens;
      this.point(ts, tokens);
    }
    if (!Array.isArray(msg.content)) return;
    for (const b of msg.content) {
      if (!b || typeof b !== 'object') continue;
      if (this.sub && b.type === 'text' && typeof b.text === 'string' && b.text.trim()) {
        // the report is the text of the last message; blocks of the same message add up
        this.answer = this.answerMsg && this.answerMsg === msg.id ? this.answer + '\n' + b.text : b.text;
        this.answerMsg = msg.id || null;
      }
      if (b.type !== 'tool_use' || !b.id || !b.input || typeof b.input !== 'object') continue;
      if (this.sub && b.name !== 'SubagentHandback') { this.tools++; this.lastTool = { ts, tool: String(b.name || '?').slice(0, 80), what: toolWhat(b.input) }; }
      if (this.sub && b.name === 'SubagentHandback' && typeof b.input.message === 'string' && b.input.message.trim()) {
        this.handback = b.input.message; // the report the agent sent back on purpose wins over its last text
        continue;
      }
      if (b.name === 'Agent' || b.name === 'Task') {
        if (this.handovers.has(b.id)) continue;
        if (this.handovers.size >= MAX_HANDOVERS) this.handovers.delete(this.handovers.keys().next().value);
        const p = clip(b.input.prompt, TEXT_MAX.prompt);
        this.handovers.set(b.id, {
          tid: b.id, ts,
          type: String(b.input.subagent_type || 'general-purpose').slice(0, 80),
          desc: clip(b.input.description, 200).text,
          prompt: p.text, promptChars: p.chars,
          fromTokens: this.tokens,   // how full the sender was when it handed over
          agentId: null, status: null, result: '', resultChars: 0, doneTs: 0,
        });
      } else if (b.name === 'SendMessage') {
        const m = clip(typeof b.input.message === 'string' ? b.input.message : b.input.content, TEXT_MAX.message);
        if (!m.chars) continue;
        if (this.messages.length >= MAX_MESSAGES) this.messages.shift();
        this.messages.push({ ts, to: String(b.input.to || b.input.recipient || '').slice(0, 120), text: m.text, chars: m.chars, fromTokens: this.tokens });
      }
    }
  }
  user(j, msg, ts) {
    if (j.isCompactSummary) {
      const c = this.compactions[this.compactions.length - 1];
      const s = clip(blocksText(msg.content), TEXT_MAX.summary);
      if (c && !c.chars) { c.summary = s.text; c.chars = s.chars; }
      return;
    }
    const c = msg.content;
    if (this.sub && !j.isMeta && typeof c === 'string' && c.trim()) {
      if (this.prompts.length < MAX_FOLLOWUPS + 1) { const p = clip(c, this.prompts.length ? TEXT_MAX.message : TEXT_MAX.prompt); this.prompts.push({ ts, text: p.text, chars: p.chars }); }
      return;
    }
    if (!Array.isArray(c)) return;
    for (const b of c) {
      if (!b || b.type !== 'tool_result' || typeof b.tool_use_id !== 'string') continue;
      const h = this.handovers.get(b.tool_use_id);
      if (!h) continue;
      const r = j.toolUseResult && typeof j.toolUseResult === 'object' ? j.toolUseResult : {};
      if (typeof r.agentId === 'string') h.agentId = r.agentId.slice(0, 80);
      h.status = typeof r.status === 'string' ? r.status.slice(0, 40) : (b.is_error ? 'error' : 'completed');
      h.async = !!r.isAsync;
      if (num(r.totalTokens)) h.totalTokens = r.totalTokens;
      if (num(r.totalDurationMs)) h.ms = r.totalDurationMs;
      if (num(r.totalToolUseCount)) h.tools = r.totalToolUseCount;
      // a background launch answers at once with a notice, not with the agent's report
      if (!h.async) { const t = clip(blocksText(b.content), TEXT_MAX.report); h.result = t.text; h.resultChars = t.chars; h.doneTs = ts; }
    }
  }
  update() {
    return tailFile(this, (l) => this.line(l), () => this.reset());
  }
}

// Per-file cache (one reader per transcript), capped so it does not grow forever.
export class ContextCache {
  constructor(max = 400) { this.max = max; this.map = new Map(); }
  get(file, opts) {
    let r = this.map.get(file);
    if (r) { this.map.delete(file); this.map.set(file, r); } else {
      r = new ContextReader(file, opts);
      this.map.set(file, r);
      while (this.map.size > this.max) this.map.delete(this.map.keys().next().value);
    }
    r.update();
    return r;
  }
}

// Subagent transcripts of a session: <transcript without .jsonl>/subagents/agent-<id>.{jsonl,meta.json}.
// Every file is checked again to be inside ~/.claude (a symlink pointing outside is refused).
export function subagentFiles(transcript, claudeHome) {
  const dir = path.join(transcript.replace(/\.jsonl$/, ''), 'subagents');
  let names;
  try { names = fs.readdirSync(dir); } catch { return []; }
  const out = [];
  for (const n of names.sort()) {
    const m = /^agent-([A-Za-z0-9_-]{1,80})\.jsonl$/.exec(n);
    if (!m) continue;
    const file = safeTranscript(path.join(dir, n), claudeHome);
    if (!file) continue;
    let meta = {};
    try {
      const mp = path.join(dir, `agent-${m[1]}.meta.json`);
      if (fs.statSync(mp).size <= MAX_META) { const raw = JSON.parse(fs.readFileSync(mp, 'utf8')); if (raw && typeof raw === 'object') meta = raw; }
    } catch {}
    out.push({ id: m[1], file, meta });
    if (out.length >= MAX_SUBAGENTS) break;
  }
  return out;
}

function subView(reader, meta, override) {
  const w = windowFor(reader.model || meta.model, reader.peak, override);
  const report = clip(reader.handback || reader.answer, TEXT_MAX.report);
  return {
    model: reader.model || (typeof meta.model === 'string' ? meta.model.slice(0, 80) : null),
    tokens: reader.tokens, peak: reader.peak, turns: reader.turns,
    window: w.window, windowGuessed: w.guessed,
    finished: meta.finished === true,
    start: reader.first, end: reader.last,
    compactions: reader.compactions.map((c) => ({ ts: c.ts, trigger: c.trigger, pre: c.pre, post: c.post })),
    followups: reader.prompts.slice(1),
    report: report.text, reportChars: report.chars,
  };
}

// The whole picture for one session: main conversation, compactions, handovers (with the
// subagent's side of each one) and messages sent to running agents.
export function sessionContext(transcript, { claudeHome, cache, window: override } = {}) {
  const main = cache.get(transcript);
  const w = windowFor(main.model, main.peak, override);
  const handovers = [...main.handovers.values()].map((h) => ({ ...h }));
  const byTid = new Map(handovers.map((h) => [h.tid, h]));
  const byAgent = new Map(handovers.filter((h) => h.agentId).map((h) => [h.agentId, h]));
  for (const a of subagentFiles(transcript, claudeHome)) {
    const reader = cache.get(a.file, { sub: true });
    let h = (typeof a.meta.toolUseId === 'string' && byTid.get(a.meta.toolUseId)) || byAgent.get(a.id);
    if (!h) {
      // an agent with no call in what was read of the main conversation (started some other way)
      const first = reader.prompts[0] || { ts: reader.first, text: '', chars: 0 };
      h = { tid: null, ts: first.ts || reader.first, type: String(a.meta.agentType || 'general-purpose').slice(0, 80), desc: clip(a.meta.description, 200).text, prompt: first.text, promptChars: first.chars, fromTokens: 0, agentId: a.id, status: null, result: '', resultChars: 0, doneTs: 0 };
      handovers.push(h);
    }
    if (!h.agentId) h.agentId = a.id;
    h.sub = subView(reader, a.meta, override);
  }
  handovers.sort((a, b) => a.ts - b.ts);
  return {
    main: { model: main.model, tokens: main.tokens, peak: main.peak, turns: main.turns, window: w.window, windowGuessed: w.guessed, series: main.points },
    compactions: main.compactions,
    handovers,
    messages: main.messages,
  };
}

// Lean list for the board: one entry per subagent of the session, with its state and what it did
// last. Read from the transcripts, so an agent that started before the hook was installed, or
// before the panel was opened, is listed too. No prompts or reports here (see sessionContext).
export const AGENT_QUIET_MS = 5 * 60 * 1000;
export function sessionAgents(transcript, { claudeHome, cache, now = Date.now() } = {}) {
  const main = cache.get(transcript);
  const byTid = main.handovers;
  const out = [];
  for (const a of subagentFiles(transcript, claudeHome)) {
    const r = cache.get(a.file, { sub: true });
    const h = typeof a.meta.toolUseId === 'string' ? byTid.get(a.meta.toolUseId) : null;
    const finished = a.meta.finished === true || !!r.handback || !!(h && h.doneTs);
    // a forked agent's transcript opens with lines copied from the conversation it came from, so
    // the moment of the handover is the better start
    const start = (h && h.ts) || r.first || 0;
    const last = r.last || start;
    out.push({
      id: a.id,
      type: String(a.meta.agentType || (h && h.type) || 'general-purpose').slice(0, 80),
      desc: clip(a.meta.description || (h && h.desc) || '', 200).text,
      model: r.model || (typeof a.meta.model === 'string' ? a.meta.model.slice(0, 80) : null),
      // running: still writing; quiet: not finished but silent for a while (waiting, stuck or cut off)
      state: finished ? 'done' : (now - last > AGENT_QUIET_MS ? 'quiet' : 'running'),
      start, last, tools: r.tools, tokens: r.tokens,
      lastTool: r.lastTool,
    });
  }
  out.sort((x, y) => x.start - y.start);
  return out;
}

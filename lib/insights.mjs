// Per-session summary the server keeps from the log (no rereading): skills used, reads,
// edits, commands, plans and where the transcript lives. From it, /api/insights computes the
// skill reference tags, unopened-reference warnings, plan vs execution and the "whys".
import path from 'node:path';
import { findSkill, readSkillText, prepareSkill, tagRead, missingRefs } from './skillrefs.mjs';
import { planVsExecution } from './plan.mjs';
import { guessTranscript, safeTranscript } from './transcript.mjs';

const MAX_ACTIONS = 20000;
const WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);

export function newSummary() {
  return { root: null, cwd: null, tp: null, skills: [], actions: [], reads: [], stops: [], plans: [] };
}

const absOf = (f, cwd) => (f ? path.resolve(cwd || '/', f) : null);

// Merge a log event into the session summary.
export function learnEvent(s, e) {
  if (e.proj) s.root = e.proj; else if (!s.root && e.cwd) s.root = e.cwd;
  if (e.cwd && !s.cwd) s.cwd = e.cwd;
  if (e.tp && !e.agent) s.tp = e.tp;
  const ts = Date.parse(e.ts) || 0;
  if (e.ev === 'PermissionRequest') return; // a question about a tool call, not the call itself
  if (e.ev === 'Stop' && !e.agent) s.stops.push(ts);
  if (e.tool === 'ExitPlanMode' && !e.agent) {
    let p = s.plans.find((x) => x.tid && x.tid === e.tid);
    if (!p) { p = { tid: e.tid, ts, text: '', state: 'presented' }; s.plans.push(p); }
    if (e.plan) p.text = e.plan;
    if (e.ev === 'PostToolUse' && e.ok !== false) p.state = 'approved';
    if (e.ev === 'PostToolUseFailure') p.state = 'failed';
    return;
  }
  const done = e.ev === 'PostToolUse' && e.ok !== false;
  const ran = e.ev === 'PostToolUse' || e.ev === 'PostToolUseFailure';
  if (s.actions.length >= MAX_ACTIONS) return;
  if (e.tool === 'Skill' && done && e.target) s.skills.push({ name: e.target, ts });
  else if (e.tool === 'Read' && done && e.file) { const f = absOf(e.file, e.cwd); s.reads.push({ tid: e.tid, file: f, ts }); s.actions.push({ ts, kind: 'read', file: f }); }
  else if (WRITE_TOOLS.has(e.tool) && done && e.file) s.actions.push({ ts, kind: e.wtype === 'create' || (e.tool === 'Write' && e.wtype !== 'update' && e.existed === false) ? 'create' : 'edit', file: absOf(e.file, e.cwd) });
  else if ((e.tool === 'Bash' || e.tool === 'PowerShell') && ran && e.cmd) s.actions.push({ ts, kind: 'bash', cmd: e.cmd, cwd: e.cwd || null });
}

// Session transcript: the path from the hook (if inside ~/.claude) or the default
// ~/.claude/projects/<folder>/<sid>.jsonl.
export function transcriptFor(s, sid, claudeHome) {
  return safeTranscript(s.tp, claudeHome) || safeTranscript(guessTranscript(claudeHome, s.cwd || s.root, sid), claudeHome, { guessed: true });
}

export function computeInsights(s, { claudeHome, sid, whyCache, withWhy, planIgnore = [] }) {
  const root = s.root;
  // skills used (once per name, first time)
  const seen = new Map();
  for (const k of s.skills) if (!seen.has(k.name)) seen.set(k.name, k.ts);
  const skills = [];
  for (const [name, ts] of seen) {
    const found = findSkill(name, root);
    if (!found) continue;
    const text = readSkillText(found.file);
    if (text == null) continue;
    skills.push(prepareSkill({ name, ts, dir: found.dir, text }, root));
  }
  const tags = {};
  for (const r of s.reads) {
    const t = tagRead(r.file, r.ts, skills, root);
    if (t.length && r.tid) tags[r.tid] = t;
  }
  // warnings: only after a turn end later than the skill use (before that it may still open it)
  const warnings = [];
  const readFiles = s.reads.map((r) => r.file);
  for (const k of skills) {
    if (!s.stops.some((t) => t >= k.ts)) continue;
    warnings.push(...missingRefs(k, readFiles));
  }
  const plans = s.plans.map((p, i) => {
    const next = s.plans[i + 1];
    return { tid: p.tid, ts: p.ts, state: p.state, cmp: p.text ? planVsExecution(p.text, s.actions, { root, from: p.ts, to: next ? next.ts : Infinity, ignore: planIgnore }) : null };
  });
  let why = null, spots = null, whyStatus = 'off';
  if (withWhy) {
    const file = transcriptFor(s, sid, claudeHome);
    if (!file) whyStatus = 'no-transcript';
    else { try { const r = whyCache.get(file); why = r.toJSON(); spots = r.spotsJSON(); whyStatus = 'ok'; } catch { why = null; spots = null; whyStatus = 'error'; } }
  }
  return { tags, warnings, plans, why, spots, whyStatus, skills: skills.map((k) => ({ name: k.name, dir: k.dir, refs: k.md.map((r) => r.ref) })) };
}

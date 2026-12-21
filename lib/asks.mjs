// Permission requests waiting for an answer on the panel (only when the server runs with --answer).
//
// The hook posts each PermissionRequest here and waits. The panel shows it with Allow and Deny. The
// first answer wins: when the request is answered in the terminal instead, Claude Code lets go of
// the hook, its connection closes and the request leaves the list. Nothing is stored on disk.
import crypto from 'node:crypto';

export const ASK_WAIT_MS = 5 * 60 * 1000;   // how long a request is held before the hook gives up
export const MAX_ASKS = 50;
// These two need the caller to send back an edited input, which Allow/Deny cannot express.
export const ASK_SKIP_TOOLS = new Set(['AskUserQuestion', 'ExitPlanMode']);
const FIELDS = ['tool', 'cmd', 'desc', 'file', 'pattern', 'path', 'url', 'query', 'target', 'cwd'];
const str = (v, n) => (typeof v === 'string' && v ? v.slice(0, n) : undefined);

// What the page may see of a request: the event the hook built (already redacted and cut there).
export function askView(e) {
  const o = {};
  for (const k of FIELDS) { const v = str(e[k], 1400); if (v) o[k] = v; }
  if (e.sub && typeof e.sub === 'object') { o.target = str(e.sub.desc, 200); o.desc = str(e.sub.type, 80); }
  if (e.agent && typeof e.agent === 'object') o.agent = { id: str(e.agent.id, 80), type: str(e.agent.type, 80) };
  return o;
}

export class Asks {
  constructor({ wait = ASK_WAIT_MS, onChange = () => {} } = {}) {
    this.wait = wait;
    this.onChange = onChange;
    this.map = new Map(); // id -> { view, settle, timer }
  }
  list() { return [...this.map.values()].map((a) => a.view); }
  // Holds the request until it is answered, dropped or timed out. Resolves to 'allow', 'deny' or
  // null (no decision: the terminal prompt stays in charge).
  open(e) {
    if (!e || typeof e !== 'object' || !str(e.sid, 80) || !str(e.tool, 200) || ASK_SKIP_TOOLS.has(e.tool) || this.map.size >= MAX_ASKS) {
      return { id: null, done: Promise.resolve(null) };
    }
    const id = crypto.randomBytes(9).toString('base64url');
    const view = { id, sid: e.sid.slice(0, 80), ts: Date.now(), ...askView(e) };
    let settle;
    const done = new Promise((resolve) => { settle = resolve; });
    const timer = setTimeout(() => this.close(id, null), this.wait);
    if (timer.unref) timer.unref();
    this.map.set(id, { view, settle, timer });
    this.onChange();
    return { id, done };
  }
  close(id, behavior) {
    const a = this.map.get(id);
    if (!a) return false;
    this.map.delete(id);
    clearTimeout(a.timer);
    a.settle(behavior === 'allow' || behavior === 'deny' ? behavior : null);
    this.onChange();
    return true;
  }
  answer(id, behavior) {
    if (behavior !== 'allow' && behavior !== 'deny') return false;
    return this.close(String(id || ''), behavior);
  }
  // The log moved on: a request whose tool call already ran (or whose turn ended) was answered
  // somewhere else, even if the hook is still connected.
  learn(e) {
    if (!this.map.size || !e || !e.sid) return;
    const turnOver = !e.agent && (e.ev === 'Stop' || e.ev === 'SessionEnd' || e.ev === 'UserPromptSubmit');
    const ran = e.ev === 'PostToolUse' || e.ev === 'PostToolUseFailure';
    if (!turnOver && !ran) return;
    const got = ran ? askView(e) : null;
    for (const [id, a] of this.map) {
      const v = a.view;
      if (v.sid !== e.sid) continue;
      const same = ran && v.tool === got.tool && (v.agent ? v.agent.id : '') === (got.agent ? got.agent.id : '') && v.cmd === got.cmd && v.file === got.file;
      if (turnOver || same) this.close(id, null);
    }
  }
}

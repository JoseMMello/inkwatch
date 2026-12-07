// "Plan vs execution": files and commands the plan text mentions, compared with what the
// session did after presenting the plan. Text heuristic: the plan is free Markdown, so a
// file cited in passing counts as "mentioned" and a file described without its name does not.
import path from 'node:path';

const EXT = 'm?[jt]sx?|cjs|json|md|mdx|css|scss|sass|less|html?|vue|svelte|astro|py|rb|go|rs|swift|kt|kts|java|c|h|cc|cpp|hpp|m|mm|cs|php|sh|zsh|bash|ya?ml|toml|ini|env|txt|lock|sql|graphql|gql|xml|plist|gradle|xcconfig|storyboard|xib|pbxproj|entitlements|strings|csv|proto|dockerfile|tf';
const FILE_RE = new RegExp(String.raw`(?:^|[\s(\[\`'"*<])((?:\.{1,2}\/|~\/|\/)?(?:[\w@.+-]+\/)*[\w@+-][\w@.+-]*\.(?:${EXT}))(?::\d+(?:-\d+)?)?(?=$|[\s)\]\`'"*>,;:!?]|\.(?:\s|$))`, 'gi');
const SPECIAL = /(?:^|[\s(\[`'"*])((?:[\w@.+-]+\/)*(?:Dockerfile|Makefile|Gemfile|Podfile|Package\.swift|\.env(?:\.\w+)?|\.gitignore))(?=$|[\s)\]`'"*,;:!?]|\.(?:\s|$))/g;
const CMD_WORDS = 'npm|npx|pnpm|yarn|bun|bunx|node|deno|tsc|eslint|prettier|jest|vitest|playwright|git|gh|make|swift|xcodebuild|xcrun|pod|python3?|pip3?|pytest|uv|poetry|ruby|bundle|rake|rails|cargo|go|docker|docker-compose|kubectl|terraform|curl|bash|sh|zsh|mvn|gradle|\\./[\\w./-]+';
const CMD_START = new RegExp(`^(?:\\$\\s*)?(?:(?:sudo|env)\\s+)?(?:[A-Z_][A-Z0-9_]*=\\S+\\s+)*(${CMD_WORDS})(?:\\s|$)`);

const norm = (c) => String(c || '').replace(/^\$\s*/, '').replace(/\s+/g, ' ').trim();

export function planRefs(md) {
  const text = String(md || '');
  const files = new Set();
  const commands = new Set();
  // commands: shell code blocks and `inline` snippets that start with a known command
  for (const m of text.matchAll(/```([\w-]*)[^\n]*\n([\s\S]*?)```/g)) {
    const lang = m[1].toLowerCase();
    const shell = /^(sh|bash|zsh|shell|console|terminal)$/.test(lang);
    if (lang && !shell) continue; // code block in another language
    for (const l of m[2].split('\n')) {
      const c = norm(l);
      if (!c || c.startsWith('#')) continue;
      // in a shell block every line is a command; in a block without a language, only lines starting with a known command
      if (shell || CMD_START.test(l.trim())) commands.add(c);
    }
  }
  const noFences = text.replace(/```[\s\S]*?```/g, ' ');
  for (const m of noFences.matchAll(/`([^`\n]+)`/g)) {
    const c = norm(m[1]);
    if (CMD_START.test(c) && c.split(' ').length >= 2) commands.add(c);
  }
  // files: anywhere in the text (including inside blocks)
  for (const re of [FILE_RE, SPECIAL]) {
    for (const m of text.matchAll(re)) {
      const before = text.slice(Math.max(0, m.index - 10), m.index + 1);
      if (/[a-z]:\/\/\S*$/i.test(before)) continue; // piece of a URL
      let f = m[1].replace(/^\.\//, '');
      if (/^[\d.]+$/.test(f.replace(/\.[a-z]+$/i, ''))) continue; // "1.2.md"? version number
      if (/^node:/.test(f)) continue;
      files.add(f);
    }
  }
  // a command is not a file ("npm test" yields nothing), but "./scripts/x.sh" is both: keep
  return { files: [...files], commands: [...commands] };
}

function matches(ref, abs, root) {
  if (!abs) return false;
  if (ref.startsWith('~/')) return abs === path.join(process.env.HOME || '', ref.slice(2));
  if (path.isAbsolute(ref)) return path.resolve(ref) === abs;
  if (root && path.resolve(root, ref) === abs) return true;
  if (ref.includes('/')) return abs.endsWith('/' + ref);
  return path.basename(abs) === ref; // name only: compare by file name
}

const relTo = (root, abs) => {
  if (!root) return abs;
  const r = path.relative(root, abs);
  return r && !r.startsWith('..') && !path.isAbsolute(r) ? r : abs;
};

// actions: [{ ts, kind: 'read'|'edit'|'create'|'bash', file?, cmd? }] (absolute files)
// Only counts what happened after the plan (from) and before the next plan (to).
export function planVsExecution(planText, actions, { root, from = -Infinity, to = Infinity, ignore = [] } = {}) {
  const { files, commands } = planRefs(planText);
  const acts = actions.filter((a) => a.ts >= from && a.ts < to);
  const touched = new Map(); // abs -> 'created' | 'edited' | 'read'
  const rank = { read: 1, edited: 2, created: 3 };
  for (const a of acts) {
    if (!a.file) continue;
    if (ignore.some((p) => a.file.startsWith(p))) continue;
    const k = a.kind === 'create' ? 'created' : a.kind === 'edit' ? 'edited' : a.kind === 'read' ? 'read' : null;
    if (!k) continue;
    const prev = touched.get(a.file);
    if (!prev || rank[k] > rank[prev]) touched.set(a.file, k);
  }
  const used = new Set();
  const planned = files.map((ref) => {
    let best = null;
    for (const [abs, k] of touched) if (matches(ref, abs, root) && (!best || rank[k] > rank[best.status])) best = { abs, status: k };
    for (const [abs] of touched) if (matches(ref, abs, root)) used.add(abs);
    return best ? { ref, status: best.status, file: relTo(root, best.abs) } : { ref, status: 'untouched' };
  });
  const extra = [...touched].filter(([abs, k]) => k !== 'read' && !used.has(abs)).map(([abs, k]) => ({ file: relTo(root, abs), status: k }));
  const ran = acts.filter((a) => a.kind === 'bash' && a.cmd).map((a) => norm(a.cmd));
  const cmds = commands.map((c) => {
    const key = c.split(' ').slice(0, 2).join(' ');
    const hit = ran.find((r) => r === c || r.includes(c) || r.includes(key));
    return hit ? { cmd: c, ran: true, as: hit === c ? undefined : hit.slice(0, 200) } : { cmd: c, ran: false };
  });
  return { files: planned, extra, commands: cmds };
}

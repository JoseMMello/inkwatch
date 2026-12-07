// "Map" tab: the project's system-map.json (services + links), strict validation, layered layout
// (no library), file path → service, and what the session did in each service.
// Format documented in the README ("System map format"). Read-only, except creating the file.
// Validation errors carry a `code` (+ `params`) the page translates; `msg` is the English text.
import fs from 'node:fs';
import path from 'node:path';

export const MAP_FILE = 'system-map.json';
export const KINDS = ['frontend', 'backend', 'worker', 'external', 'infra', 'data'];
export const LINK_TYPES = ['http', 'event', 'queue', 'nginx', 'db', 'cms', 'other'];
export const ASYNC_TYPES = new Set(['event', 'queue']);
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const MAX_MAP = 512 * 1024;
const MAX_SERVICES = 300, MAX_LINKS = 2000;
const TOP_KEYS = new Set(['name', 'services', 'links', '$schema', 'version', 'description']);
const SERVICE_KEYS = new Set(['id', 'name', 'path', 'kind', 'description', 'contract', 'agents_md', 'owner', 'repo', 'url']);
const LINK_KEYS = new Set(['from', 'to', 'type', 'label', 'description']);
const PROJECT_MARKERS = ['package.json', 'go.mod', 'pyproject.toml', 'pom.xml', 'Gemfile', 'Cargo.toml', '.git'];
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', 'out', 'target', 'vendor', '__pycache__']);

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const extraKey = (k) => k.startsWith('x-');
const inside = (child, parent) => !!child && !!parent && (child === parent || child.startsWith(parent.replace(/\/+$/, '') + path.sep));

// English text for each validation code (the page has its own translations).
export const MAP_MSG = {
  'root.object': () => 'the file must be a JSON object { "name", "services", "links" }',
  'field.unknownTop': () => 'unknown field (use x-<name> for your own fields)',
  'field.unknown': () => 'unknown field',
  'name.text': () => 'must be text (up to 120 characters)',
  'services.missing': () => 'missing the list of services (array)',
  'services.empty': () => 'the list is empty',
  'services.tooMany': (p) => `too many services (max ${p.max})`,
  'item.object': () => 'must be an object',
  'id.format': () => 'required: letters, digits, - or _ (up to 64), starting with a letter or digit',
  'id.duplicate': (p) => `"${p.id}" repeated: every id must be unique`,
  'svcname.required': () => 'required: text up to 120 characters',
  'enum.required': (p) => `required, one of: ${p.values}`,
  'path.listSize': () => 'empty or too long list (up to 30)',
  'path.empty': () => 'must be non-empty text',
  'path.long': () => 'too long',
  'path.relative': () => 'must be relative to the system-map.json folder (no leading / or ~)',
  'path.char': () => 'invalid character',
  'path.escapes': () => 'leaves the system-map.json folder (..)',
  'agents.md': () => 'must be a .md file',
  'text.max': (p) => `text up to ${p.max} characters`,
  'links.array': () => 'must be a list (array)',
  'links.tooMany': (p) => `too many links (max ${p.max})`,
  'link.idRequired': () => 'required: the id of a service',
  'link.unknownId': (p) => `"${p.id}" is not the id of any service`,
  'link.self': () => 'link from a service to itself',
  'file.tooBig': () => 'larger than 512 KB',
  'json.invalid': (p) => `invalid JSON: ${p.detail}`,
  'file.unreadable': (p) => `could not read: ${p.detail}`,
};
const mapErr = (where, code, params) => ({ where, code, ...(params ? { params } : {}), msg: MAP_MSG[code](params || {}) });

// Path relative to the map file: nothing absolute, nothing that leaves the map folder. Returns an error code.
function relOk(p) {
  if (typeof p !== 'string' || !p.trim()) return 'path.empty';
  if (p.length > 400) return 'path.long';
  if (path.isAbsolute(p) || /^[A-Za-z]:[\\/]/.test(p) || p.startsWith('~')) return 'path.relative';
  if (p.includes('\0')) return 'path.char';
  const norm = path.posix.normalize(p.replace(/\\/g, '/'));
  if (norm === '..' || norm.startsWith('../')) return 'path.escapes';
  return null;
}
const normRel = (p) => { const n = path.posix.normalize(p.replace(/\\/g, '/')).replace(/\/+$/, ''); return n === '' ? '.' : n; };
const optStr = (v, max) => v === undefined || (typeof v === 'string' && v.length <= max);

// ---------- validation ----------
// Returns { errors, map }: `map` holds only the valid services and links (the rest become errors, the tab keeps working).
export function validateMap(raw) {
  const errors = [];
  const err = (where, code, params) => errors.push(mapErr(where, code, params));
  if (!isObj(raw)) { err('(root)', 'root.object'); return { errors, map: { name: '', services: [], links: [] } }; }
  for (const k of Object.keys(raw)) if (!TOP_KEYS.has(k) && !extraKey(k)) err(k, 'field.unknownTop');
  if (!optStr(raw.name, 120)) err('name', 'name.text');
  const services = [];
  if (!Array.isArray(raw.services)) err('services', 'services.missing');
  else if (!raw.services.length) err('services', 'services.empty');
  else if (raw.services.length > MAX_SERVICES) err('services', 'services.tooMany', { max: MAX_SERVICES });
  const seen = new Set();
  (Array.isArray(raw.services) ? raw.services.slice(0, MAX_SERVICES) : []).forEach((s, i) => {
    const w = `services[${i}]`;
    if (!isObj(s)) return err(w, 'item.object');
    const before = errors.length;
    for (const k of Object.keys(s)) if (!SERVICE_KEYS.has(k) && !extraKey(k)) err(`${w}.${k}`, 'field.unknown');
    if (typeof s.id !== 'string' || !ID_RE.test(s.id)) err(`${w}.id`, 'id.format');
    else if (seen.has(s.id)) err(`${w}.id`, 'id.duplicate', { id: s.id });
    if (typeof s.name !== 'string' || !s.name.trim() || s.name.length > 120) err(`${w}.name`, 'svcname.required');
    if (!KINDS.includes(s.kind)) err(`${w}.kind`, 'enum.required', { values: KINDS.join(', ') });
    const paths = Array.isArray(s.path) ? s.path : [s.path];
    if (Array.isArray(s.path) && (!s.path.length || s.path.length > 30)) err(`${w}.path`, 'path.listSize');
    paths.forEach((p, j) => { const c = relOk(p); if (c) err(`${w}.path${Array.isArray(s.path) ? `[${j}]` : ''}`, c); });
    for (const k of ['contract', 'agents_md']) if (s[k] !== undefined) { const c = relOk(s[k]); if (c) err(`${w}.${k}`, c); }
    if (typeof s.agents_md === 'string' && !/\.(md|markdown)$/i.test(s.agents_md)) err(`${w}.agents_md`, 'agents.md');
    if (!optStr(s.description, 2000)) err(`${w}.description`, 'text.max', { max: 2000 });
    for (const k of ['owner', 'repo', 'url']) if (!optStr(s[k], 200)) err(`${w}.${k}`, 'text.max', { max: 200 });
    if (typeof s.id === 'string' && ID_RE.test(s.id)) seen.add(s.id);
    if (errors.length !== before) return;
    services.push({
      id: s.id, name: s.name.trim(), kind: s.kind, paths: paths.map(normRel),
      description: s.description || '', contract: s.contract ? normRel(s.contract) : null,
      agents_md: s.agents_md ? normRel(s.agents_md) : null, owner: s.owner || '', repo: s.repo || '', url: s.url || '',
    });
  });
  const ids = new Set(services.map((s) => s.id));
  const links = [];
  if (raw.links !== undefined && !Array.isArray(raw.links)) err('links', 'links.array');
  else if (Array.isArray(raw.links) && raw.links.length > MAX_LINKS) err('links', 'links.tooMany', { max: MAX_LINKS });
  (Array.isArray(raw.links) ? raw.links.slice(0, MAX_LINKS) : []).forEach((l, i) => {
    const w = `links[${i}]`;
    if (!isObj(l)) return err(w, 'item.object');
    const before = errors.length;
    for (const k of Object.keys(l)) if (!LINK_KEYS.has(k) && !extraKey(k)) err(`${w}.${k}`, 'field.unknown');
    for (const k of ['from', 'to']) {
      if (typeof l[k] !== 'string' || !l[k]) err(`${w}.${k}`, 'link.idRequired');
      else if (!seen.has(l[k])) err(`${w}.${k}`, 'link.unknownId', { id: l[k] });
    }
    if (typeof l.from === 'string' && l.from === l.to) err(w, 'link.self');
    if (!LINK_TYPES.includes(l.type)) err(`${w}.type`, 'enum.required', { values: LINK_TYPES.join(', ') });
    if (!optStr(l.label, 120)) err(`${w}.label`, 'text.max', { max: 120 });
    if (!optStr(l.description, 1000)) err(`${w}.description`, 'text.max', { max: 1000 });
    if (errors.length !== before) return;
    if (!ids.has(l.from) || !ids.has(l.to)) return; // the service exists but was dropped by another error
    links.push({ from: l.from, to: l.to, type: l.type, label: l.label || '', description: l.description || '' });
  });
  return { errors, map: { name: typeof raw.name === 'string' ? raw.name : '', services, links } };
}

// Text → { errors, map }, with the position of the JSON error when available.
export function parseMap(text) {
  if (Buffer.byteLength(text) > MAX_MAP) return { errors: [mapErr('(file)', 'file.tooBig')], map: { name: '', services: [], links: [] } };
  let raw;
  try { raw = JSON.parse(text.replace(/^﻿/, '')); } catch (e) {
    const m = /position (\d+)/.exec(e.message);
    let where = '(JSON)';
    if (m) { const before = text.slice(0, Number(m[1])); where = `line ${before.split('\n').length}, column ${before.length - before.lastIndexOf('\n')}`; }
    return { errors: [mapErr(where, 'json.invalid', { detail: e.message })], map: { name: '', services: [], links: [] } };
  }
  return validateMap(raw);
}

// ---------- path → service (longest prefix) ----------
// Each service path becomes one or two absolutes (the map folder as given and with links resolved:
// /tmp x /private/tmp no macOS). File exactly equal or inside the folder; the longest wins.
export function servicePrefixes(services, mapDir) {
  const dirs = [path.resolve(mapDir)];
  try { const r = fs.realpathSync(mapDir); if (r !== dirs[0]) dirs.push(r); } catch {}
  const out = [];
  for (const s of services) for (const p of s.paths) for (const d of dirs) out.push({ id: s.id, abs: path.resolve(d, p) });
  return out.sort((a, b) => b.abs.length - a.abs.length);
}
export function serviceFor(file, prefixes) {
  if (!file) return null;
  const f = path.resolve(file);
  for (const p of prefixes) if (inside(f, p.abs)) return p.id;
  return null;
}

// ---------- find the map: session root, then up to two folders above ----------
export function findMap(root, maxUp = 2) {
  if (!root) return null;
  let dir = path.resolve(root);
  for (let up = 0; up <= maxUp; up++) {
    const file = path.join(dir, MAP_FILE);
    try { if (fs.statSync(file).isFile()) return { file, dir, up }; } catch {}
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

// ---------- project-looking folders ----------
function readJson(file, max = 256 * 1024) {
  try { const st = fs.statSync(file); if (!st.isFile() || st.size > max) return null; return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}
const FRONT_DEPS = ['react', 'react-dom', 'vue', 'svelte', 'next', 'nuxt', '@angular/core', '@remix-run/react', 'astro', 'vite', 'solid-js', 'preact', '@sveltejs/kit'];
export function guessKind(dir) {
  const pkg = readJson(path.join(dir, 'package.json'));
  if (pkg) {
    const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
    return FRONT_DEPS.some((d) => d in deps) ? 'frontend' : 'backend';
  }
  return 'backend';
}
export function listDirs(dir) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
  return entries.filter((e) => !e.name.startsWith('.') && !SKIP_DIRS.has(e.name) && (e.isDirectory() || (e.isSymbolicLink() && isDir(path.join(dir, e.name)))))
    .map((e) => e.name).sort((a, b) => a.localeCompare(b));
}
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const exists = (p) => { try { fs.statSync(p); return true; } catch { return false; } };
export function findProjects(dir) {
  const out = [];
  for (const name of listDirs(dir)) {
    const abs = path.join(dir, name);
    const markers = PROJECT_MARKERS.filter((m) => exists(path.join(abs, m)));
    if (markers.length) out.push({ name, abs, markers, kind: guessKind(abs) });
  }
  return out;
}

const slug = (s) => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'service';
// Starter map from the folders found (no links: only people who know the system know who calls whom).
export function starterMap(root, projects) {
  const used = new Set();
  const uid = (base) => { let id = slug(base), n = 2; while (used.has(id)) id = `${slug(base)}-${n++}`; used.add(id); return id; };
  const services = projects.length
    ? projects.map((p) => ({ id: uid(p.name), name: p.name, path: `${p.name}/`, kind: p.kind, description: `TODO: what ${p.name} does (kind guessed from ${p.markers.includes('package.json') ? 'package.json' : p.markers[0]}; check it).` }))
    : [{ id: uid(path.basename(root)), name: path.basename(root), path: '.', kind: guessKind(root), description: 'TODO: split into services (one folder per service) and connect them with "links".' }];
  return { name: path.basename(root), services, links: [] };
}

// ---------- layered layout (longest path + crossing reduction) ----------
export const NODE_W = 208, NODE_H = 96;
const GAP_X = 100, GAP_Y = 30, DUMMY_H = 14, PAD = 40;

export function layoutMap(services, links) {
  const ids = services.map((s) => s.id);
  const idx = new Map(ids.map((id, i) => [id, i]));
  const kindOf = new Map(services.map((s) => [s.id, s.kind]));
  const edges = links.map((l, i) => ({ i, s: l.from, t: l.to })).filter((e) => idx.has(e.s) && idx.has(e.t) && e.s !== e.t);
  // 1) remove cycles: DFS in file order; back edge is reversed (layout only)
  const out = new Map(ids.map((id) => [id, []]));
  for (const e of edges) out.get(e.s).push(e);
  const state = new Map();
  const visit = (v) => {
    state.set(v, 1);
    for (const e of out.get(v)) {
      const st = state.get(e.t);
      if (st === 1) e.rev = true;
      else if (!st) visit(e.t);
    }
    state.set(v, 2);
  };
  for (const id of ids) if (!state.get(id)) visit(id);
  const fwd = edges.map((e) => (e.rev ? { ...e, s: e.t, t: e.s } : e));
  const connected = new Set(fwd.flatMap((e) => [e.s, e.t]));
  // 2) layers: longest path; sources move down next to their first successor
  const preds = new Map(ids.map((id) => [id, []])), succs = new Map(ids.map((id) => [id, []]));
  for (const e of fwd) { preds.get(e.t).push(e.s); succs.get(e.s).push(e.t); }
  const layer = new Map();
  const indeg = new Map(ids.map((id) => [id, preds.get(id).length]));
  const queue = ids.filter((id) => connected.has(id) && indeg.get(id) === 0);
  for (const id of queue) layer.set(id, 0);
  while (queue.length) {
    const v = queue.shift();
    for (const t of succs.get(v)) {
      layer.set(t, Math.max(layer.get(t) || 0, layer.get(v) + 1));
      indeg.set(t, indeg.get(t) - 1);
      if (indeg.get(t) === 0) queue.push(t);
    }
  }
  for (const id of ids) if (connected.has(id) && !preds.get(id).length && succs.get(id).length) layer.set(id, Math.min(...succs.get(id).map((t) => layer.get(t))) - 1);
  // 3) dummy nodes on long edges (to route around cards and join crossing reduction)
  const nLayers = connected.size ? Math.max(...[...layer.values()]) + 1 : 0;
  const layers = Array.from({ length: nLayers }, () => []);
  for (const id of ids) if (connected.has(id)) layers[layer.get(id)].push({ id, dummy: false });
  const segs = []; // edges between adjacent layers: { a, b, edge }
  const chains = new Map(); // edge.i -> [node ids in layout order]
  let dn = 0;
  for (const e of fwd) {
    const chain = [e.s];
    let prev = e.s;
    for (let L = layer.get(e.s) + 1; L < layer.get(e.t); L++) {
      const d = `__d${dn++}`;
      layers[L].push({ id: d, dummy: true });
      layer.set(d, L);
      segs.push({ a: prev, b: d }); chain.push(d); prev = d;
    }
    segs.push({ a: prev, b: e.t }); chain.push(e.t);
    chains.set(e.i, chain);
  }
  const up = new Map(), down = new Map();
  for (const sg of segs) { (down.get(sg.a) || down.set(sg.a, []).get(sg.a)).push(sg.b); (up.get(sg.b) || up.set(sg.b, []).get(sg.b)).push(sg.a); }
  // 4) order within the layer: barycenter, back and forth, keeping the best
  const pos = new Map();
  const setPos = () => layers.forEach((Lr) => Lr.forEach((n, i) => pos.set(n.id, i)));
  setPos();
  const crossings = () => {
    let c = 0;
    for (let L = 0; L < layers.length - 1; L++) {
      const es = segs.filter((sg) => layer.get(sg.a) === L);
      for (let x = 0; x < es.length; x++) for (let y = x + 1; y < es.length; y++) {
        const p = pos.get(es[x].a) - pos.get(es[y].a), q = pos.get(es[x].b) - pos.get(es[y].b);
        if (p * q < 0) c++;
      }
    }
    return c;
  };
  let best = layers.map((Lr) => Lr.slice()), bestC = crossings();
  for (let it = 0; it < 12 && bestC > 0; it++) {
    const goingDown = it % 2 === 0;
    const order = goingDown ? layers.map((_, i) => i).slice(1) : layers.map((_, i) => i).reverse().slice(1);
    for (const L of order) {
      const nb = goingDown ? up : down;
      const bc = new Map(layers[L].map((n) => {
        const ns = nb.get(n.id) || [];
        return [n.id, ns.length ? ns.reduce((a, x) => a + pos.get(x), 0) / ns.length : pos.get(n.id)];
      }));
      layers[L].sort((a, b) => bc.get(a.id) - bc.get(b.id) || pos.get(a.id) - pos.get(b.id));
      layers[L].forEach((n, i) => pos.set(n.id, i));
    }
    const c = crossings();
    if (c < bestC) { bestC = c; best = layers.map((Lr) => Lr.slice()); }
  }
  best.forEach((Lr, i) => { layers[i] = Lr; });
  setPos();
  // 5) coordinates: columns left to right, each column centered on the tallest
  const colH = layers.map((Lr) => Lr.reduce((a, n, i) => a + (n.dummy ? DUMMY_H : NODE_H) + (i ? GAP_Y : 0), 0));
  const maxH = Math.max(0, ...colH);
  const at = new Map();
  layers.forEach((Lr, L) => {
    let y = PAD + (maxH - colH[L]) / 2;
    const x = PAD + L * (NODE_W + GAP_X);
    for (const n of Lr) { const h = n.dummy ? DUMMY_H : NODE_H; at.set(n.id, { x, y, h, dummy: n.dummy }); y += h + GAP_Y; }
  });
  // 6) loose (no links): grid at the bottom, grouped by type
  const loose = ids.filter((id) => !connected.has(id)).sort((a, b) => KINDS.indexOf(kindOf.get(a)) - KINDS.indexOf(kindOf.get(b)) || idx.get(a) - idx.get(b));
  const graphW = nLayers ? PAD * 2 + nLayers * NODE_W + (nLayers - 1) * GAP_X : 0;
  const cols = Math.max(1, nLayers ? Math.max(Math.floor((graphW - PAD * 2 + GAP_X) / (NODE_W + GAP_X)), Math.min(loose.length, 4)) : Math.min(loose.length, 4));
  const y0 = nLayers ? PAD + maxH + 70 : PAD;
  loose.forEach((id, i) => at.set(id, { x: PAD + (i % cols) * (NODE_W + GAP_X), y: y0 + Math.floor(i / cols) * (NODE_H + GAP_Y + 10), h: NODE_H }));
  // 7) ports: several edges on the same card side spread out instead of leaving from one point
  const outs = new Map(), ins = new Map();
  for (const e of fwd) {
    const ch = chains.get(e.i);
    (outs.get(ch[0]) || outs.set(ch[0], []).get(ch[0])).push({ i: e.i, toward: at.get(ch[1]).y + at.get(ch[1]).h / 2 });
    const last = ch[ch.length - 1], pre = ch[ch.length - 2];
    (ins.get(last) || ins.set(last, []).get(last)).push({ i: e.i, toward: at.get(pre).y + at.get(pre).h / 2 });
  }
  const port = new Map();
  const spread = (m, side) => {
    for (const [id, list] of m) {
      list.sort((a, b) => a.toward - b.toward || a.i - b.i);
      const a = at.get(id), span = NODE_H * 0.56;
      list.forEach((p, k) => port.set(`${side}${p.i}`, a.y + a.h / 2 + (list.length > 1 ? -span / 2 + (span * k) / (list.length - 1) : 0)));
    }
  };
  spread(outs, 'o'); spread(ins, 'i');
  const edgesOut = fwd.map((e) => {
    const ch = chains.get(e.i);
    const pts = [];
    ch.forEach((id, k) => {
      const a = at.get(id);
      if (k === 0) pts.push([a.x + NODE_W, port.get(`o${e.i}`)]);
      else if (k === ch.length - 1) pts.push([a.x, port.get(`i${e.i}`)]);
      else { const cy = a.y + a.h / 2; pts.push([a.x, cy], [a.x + NODE_W, cy]); }
    });
    if (e.rev) pts.reverse();
    // label: middle of the longest segment
    let bi = 0, bl = -1;
    for (let k = 0; k < pts.length - 1; k++) { const l = Math.hypot(pts[k + 1][0] - pts[k][0], pts[k + 1][1] - pts[k][1]); if (l > bl) { bl = l; bi = k; } }
    const label = [(pts[bi][0] + pts[bi + 1][0]) / 2, (pts[bi][1] + pts[bi + 1][1]) / 2];
    return { i: e.i, from: links[e.i].from, to: links[e.i].to, points: pts.map(([x, y]) => [Math.round(x), Math.round(y)]), label: label.map(Math.round), back: !!e.rev };
  });
  const nodes = ids.map((id) => { const a = at.get(id); return { id, x: Math.round(a.x), y: Math.round(a.y), w: NODE_W, h: NODE_H, layer: connected.has(id) ? layer.get(id) : null }; });
  const width = Math.max(...nodes.map((n) => n.x + n.w), 0) + PAD;
  const height = Math.max(...nodes.map((n) => n.y + n.h), 0) + PAD;
  return { width, height, nodes, edges: edgesOut, crossings: bestC };
}

// ---------- what the session did in each service ----------
// actions: [{ ts, kind: read|edit|create|bash, file?, cwd? }] (lib/insights.mjs). Commands count by the
// folder they ran in, but do not enter "read/edited" nor "outside the map".
export function sessionOverlay(actions, prefixes, { mapDir, maxFiles = 200, maxPath = 60 } = {}) {
  const nodes = {};
  const steps = [];
  const unmapped = new Map();
  let latest = null;
  const dirs = [path.resolve(mapDir || '/')];
  try { const r = fs.realpathSync(mapDir); if (r !== dirs[0]) dirs.push(r); } catch {}
  for (const a of actions) {
    const target = a.kind === 'bash' ? a.cwd : a.file;
    if (!target) continue;
    const id = serviceFor(target, prefixes);
    if (!id) {
      if (a.kind !== 'bash' && dirs.some((d) => inside(path.resolve(target), d))) {
        const u = unmapped.get(a.file) || { path: a.file, reads: 0, edits: 0 };
        if (a.kind === 'read') u.reads++; else u.edits++;
        unmapped.set(a.file, u);
      }
      continue;
    }
    const n = nodes[id] || (nodes[id] = { reads: 0, edits: 0, creates: 0, bash: 0, last: 0, files: new Map() });
    n.last = Math.max(n.last, a.ts || 0);
    if (a.kind === 'bash') n.bash++;
    else {
      const f = n.files.get(a.file) || { path: a.file, reads: 0, edits: 0, created: false, last: 0 };
      if (a.kind === 'read') { n.reads++; f.reads++; } else { n.edits++; f.edits++; if (a.kind === 'create') { f.created = true; n.creates++; } }
      f.last = Math.max(f.last, a.ts || 0);
      n.files.set(a.file, f);
    }
    if (!steps.length || steps[steps.length - 1].id !== id) steps.push({ id, ts: a.ts || 0 });
    latest = { id, ts: a.ts || 0, kind: a.kind };
  }
  const outNodes = {};
  for (const [id, n] of Object.entries(nodes)) {
    const files = [...n.files.values()].sort((a, b) => b.last - a.last);
    outNodes[id] = { reads: n.reads, edits: n.edits, creates: n.creates, bash: n.bash, last: n.last, files: files.slice(0, maxFiles), moreFiles: Math.max(0, files.length - maxFiles) };
  }
  const first = Math.max(0, steps.length - maxPath);
  return { nodes: outNodes, latest, path: steps.slice(first).map((s, k) => ({ ...s, n: first + k + 1 })), pathTotal: steps.length, unmapped: [...unmapped.values()].slice(0, 200) };
}

// ---------- possible drift (heuristic) ----------
export function driftHints(map, mapDir, prefixes) {
  const covered = (abs) => prefixes.some((p) => inside(abs, p.abs) || inside(p.abs, abs));
  const projects = findProjects(mapDir).filter((p) => !covered(p.abs)).map((p) => ({ name: p.name, markers: p.markers }));
  const projectNames = new Set(projects.map((p) => p.name));
  // top-level folders without a service (weaker: may be a support folder, like scripts/)
  const folders = listDirs(mapDir).filter((n) => !projectNames.has(n) && !covered(path.join(mapDir, n)));
  const missing = [];
  for (const s of map.services) for (const p of s.paths) if (!exists(path.resolve(mapDir, p))) missing.push({ id: s.id, path: p });
  return { projects, folders, missing };
}

// ---------- everything for /api/map ----------
export function mapForSession(summary, { maxUp = 2 } = {}) {
  const root = summary && summary.root ? path.resolve(summary.root) : null;
  if (!root) return { root: null, mode: 'none' };
  const found = findMap(root, maxUp);
  const actions = summary.actions || [];
  if (found) {
    let text = null, errors = [], map;
    try {
      const st = fs.statSync(found.file);
      if (st.size > MAX_MAP) errors = [mapErr('(file)', 'file.tooBig')];
      else text = fs.readFileSync(found.file, 'utf8');
    } catch (e) { errors = [mapErr('(file)', 'file.unreadable', { detail: e.code || e.message })]; }
    if (text != null) ({ errors, map } = parseMap(text));
    else map = { name: '', services: [], links: [] };
    const prefixes = servicePrefixes(map.services, found.dir);
    const rootReal = realish(root);
    const services = map.services.map((s) => ({
      ...s,
      exists: s.paths.map((p) => exists(path.resolve(found.dir, p))),
      contract: s.contract ? describeFile(found.dir, s.contract, root, rootReal) : null,
      agents: describeAgents(found.dir, s, root, rootReal),
    }));
    return {
      root, mode: 'map', file: found.file, dir: found.dir, up: found.up, name: map.name || path.basename(found.dir), errors,
      services, links: map.links, layout: layoutMap(map.services, map.links),
      overlay: sessionOverlay(actions, prefixes, { mapDir: found.dir }),
      drift: driftHints(map, found.dir, prefixes),
    };
  }
  const projects = findProjects(root);
  const services = projects.map((p) => ({ id: slug(p.name), name: p.name, kind: p.kind, paths: [`${p.name}/`], description: `pasta com ${p.markers.join(', ')}`, contract: null, agents: describeAgents(root, { paths: [p.name] }, root, realish(root)), exists: [true] }));
  // unique ids even with similar names
  const used = new Set();
  for (const s of services) { let id = s.id, n = 2; while (used.has(id)) id = `${s.id}-${n++}`; used.add(id); s.id = id; }
  const prefixes = servicePrefixes(services, root);
  return {
    root, mode: 'fallback', file: null, dir: root, name: path.basename(root), errors: [],
    services, links: [], layout: layoutMap(services, []),
    overlay: sessionOverlay(actions, prefixes, { mapDir: root }),
    starter: JSON.stringify(starterMap(root, projects), null, 2) + '\n',
    target: path.join(root, MAP_FILE),
  };
}

function realish(p) { try { return fs.realpathSync(p); } catch { return path.resolve(p); } }
// File cited by the map: does it exist? is it inside the session folder (then /file shows it)?
function describeFile(mapDir, rel, root, rootReal) {
  const abs = path.resolve(mapDir, rel);
  const ex = exists(abs);
  const r = ex ? realish(abs) : abs;
  return { path: rel, abs, exists: ex, inRoot: inside(r, rootReal) || inside(abs, root) };
}
// Service AGENTS.md: the one declared in agents_md or, without it, <service folder>/AGENTS.md.
function describeAgents(mapDir, s, root, rootReal) {
  if (s.agents_md) return describeFile(mapDir, s.agents_md, root, rootReal);
  for (const p of s.paths || []) {
    const f = path.join(path.resolve(mapDir, p), 'AGENTS.md');
    if (exists(f) && isDir(path.resolve(mapDir, p))) return { ...describeFile(mapDir, path.posix.join(p, 'AGENTS.md'), root, rootReal), implicit: true };
  }
  return null;
}

// AGENTS.md content of a service (read-only): .md only, inside the map folder after resolving links.
export function readAgentsDoc(summary, id, { maxUp = 2, max = 300 * 1024 } = {}) {
  const m = mapForSession(summary, { maxUp });
  const s = (m.services || []).find((x) => x.id === id);
  if (!s) return { status: 404, body: { error: 'unknown service', code: 'map.unknownService' } };
  if (!s.agents || !s.agents.exists) return { status: 404, body: { error: 'this service has no AGENTS.md', code: 'map.noAgents' } };
  const dirReal = realish(m.dir);
  const r = realish(s.agents.abs);
  if (!inside(r, dirReal) || !/\.(md|markdown)$/i.test(r)) return { status: 403, body: { error: 'AGENTS.md outside the map folder: read refused', code: 'map.agentsOutside' } };
  let st; try { st = fs.statSync(r); } catch { return { status: 404, body: { error: 'does not exist', code: 'file.missing' } }; }
  if (!st.isFile()) return { status: 404, body: { error: 'not a file', code: 'file.notfile' } };
  const fd = fs.openSync(r, 'r');
  const buf = Buffer.alloc(Math.min(st.size, max));
  try { fs.readSync(fd, buf, 0, buf.length, 0); } finally { fs.closeSync(fd); }
  return { status: 200, body: { path: s.agents.abs, content: buf.toString('utf8'), truncated: st.size > max } };
}

// Create system-map.json at the session root: only that name, only if it does not exist yet, only if valid.
export class MapRefused extends Error { constructor(msg, status = 400, code = 'refused', params) { super(msg); this.status = status; this.code = code; this.params = params; } }
export function createMap(root, content) {
  if (!root) throw new MapRefused('session has no project folder', 403, 'session.noroot');
  if (typeof content !== 'string') throw new MapRefused('missing content', 403, 'content.missing');
  const { errors } = parseMap(content);
  if (errors.length) throw new MapRefused(`the map has ${errors.length} error(s): ${errors.slice(0, 3).map((e) => `${e.where}: ${e.msg}`).join('; ')}`, 400, 'map.invalid', { count: errors.length, first: errors.slice(0, 3).map((e) => `${e.where}: ${e.msg}`).join('; ') });
  const dir = path.resolve(root);
  if (!isDir(dir)) throw new MapRefused('project folder does not exist', 404, 'project.missing');
  const target = path.join(dir, MAP_FILE);
  if (exists(target)) throw new MapRefused(`${MAP_FILE} already exists; edit it in your editor`, 409, 'file.exists', { file: MAP_FILE });
  fs.writeFileSync(target, content, { flag: 'wx' });
  return { path: target };
}

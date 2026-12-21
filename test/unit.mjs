// Unit tests (no dependencies): node --test test/unit.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { citedPaths, mdRefs, resolveRef, prepareSkill, tagRead, missingRefs, containsPath, findSkill } from '../lib/skillrefs.mjs';
import { planRefs, planVsExecution } from '../lib/plan.mjs';
import { WhyReader, WhyCache, summarize, safeTranscript, guessTranscript, projectSlug, leanPatch, mapLine, firstChange } from '../lib/transcript.mjs';
import { newSummary, learnEvent, computeInsights } from '../lib/insights.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aw-unit-')));

// ---------------- skills ----------------
const SKILL = `---
name: revisar
description: revisa
---
# Revisar
1. Leia [o guia](references/a.md) antes de tudo.
2. Depois abra \`references/b.md\` e siga o checklist.
3. Veja também docs/estilo.md e ./scripts/check.sh.
4. Exemplo online: https://exemplo.com/guia.md (não é arquivo local) e [âncora](#passos).
5. O próprio SKILL.md não conta. Nem [site](https://x.dev/a.md).
`;

test('citedPaths: links, backticks, loose words; no URL or anchor', () => {
  const c = citedPaths(SKILL);
  for (const p of ['references/a.md', 'references/b.md', 'docs/estilo.md', 'scripts/check.sh']) assert.ok(c.includes(p), p);
  assert.ok(!c.some((p) => /exemplo\.com|x\.dev|^#/.test(p)), c.join(','));
});

test('mdRefs: only .md and without SKILL.md itself', () => {
  assert.deepEqual(mdRefs(SKILL).sort(), ['docs/estilo.md', 'references/a.md', 'references/b.md']);
});

test('resolveRef: pasta da skill primeiro, depois a raiz do projeto', () => {
  const ex = new Set(['/p/docs/estilo.md', '/p/.claude/skills/revisar/references/a.md']);
  const has = (f) => ex.has(f);
  assert.equal(resolveRef('references/a.md', '/p/.claude/skills/revisar', '/p', has).abs, '/p/.claude/skills/revisar/references/a.md');
  const d = resolveRef('docs/estilo.md', '/p/.claude/skills/revisar', '/p', has);
  assert.equal(d.abs, '/p/docs/estilo.md'); assert.equal(d.exists, true);
  assert.equal(resolveRef('nada.md', '/p/.claude/skills/revisar', '/p', has).exists, false);
});

test('containsPath: palavra inteira', () => {
  assert.ok(containsPath('abra `references/a.md`.', 'references/a.md'));
  assert.ok(containsPath('em skills/x/references/a.md', 'references/a.md'));
  assert.ok(!containsPath('abra xreferences/a.md', 'references/a.md'));
  assert.ok(!containsPath('abra references/a.mdx', 'references/a.md'));
});

function fixture() {
  const T = tmp();
  const dir = path.join(T, '.claude', 'skills', 'revisar');
  fs.mkdirSync(path.join(dir, 'references'), { recursive: true });
  fs.mkdirSync(path.join(T, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), SKILL);
  for (const f of ['references/a.md', 'references/b.md', 'references/extra.md']) fs.writeFileSync(path.join(dir, f), '# x\n');
  fs.writeFileSync(path.join(T, 'docs', 'estilo.md'), '# estilo\n');
  fs.writeFileSync(path.join(T, 'outro.md'), '# outro\n');
  return { T, dir };
}

test('tagRead: skill reference, cited by the skill, nothing before using the skill', () => {
  const { T, dir } = fixture();
  const k = prepareSkill({ name: 'revisar', ts: 100, dir, text: SKILL }, T);
  assert.deepEqual(tagRead(path.join(dir, 'references/a.md'), 200, [k], T), [{ kind: 'ref', skill: 'revisar', cited: true }]);
  assert.deepEqual(tagRead(path.join(dir, 'references/extra.md'), 200, [k], T), [{ kind: 'ref', skill: 'revisar', cited: false }]);
  assert.deepEqual(tagRead(path.join(T, 'docs/estilo.md'), 200, [k], T), [{ kind: 'cited', skill: 'revisar' }]);
  assert.deepEqual(tagRead(path.join(T, 'outro.md'), 200, [k], T), []);
  assert.deepEqual(tagRead(path.join(dir, 'references/a.md'), 50, [k], T), [], 'a read before the skill is not tagged');
  assert.deepEqual(tagRead(path.join(dir, 'SKILL.md'), 200, [k], T), [], 'SKILL.md itself is not a reference');
});

test('missingRefs: existing .md refs that were not read', () => {
  const { T, dir } = fixture();
  const k = prepareSkill({ name: 'revisar', ts: 100, dir, text: SKILL + '\nVeja references/nao-existe.md\n' }, T);
  const miss = missingRefs(k, [path.join(dir, 'references/a.md')]);
  assert.deepEqual(miss.map((m) => m.ref).sort(), ['docs/estilo.md', 'references/b.md']);
  assert.equal(missingRefs(k, [path.join(dir, 'references/a.md'), path.join(dir, 'references/b.md'), path.join(T, 'docs/estilo.md')]).length, 0);
});

test('findSkill: pela pasta e pelo name do frontmatter', () => {
  const { T, dir } = fixture();
  assert.equal(findSkill('revisar', T).dir, dir);
  const d2 = path.join(T, '.claude', 'skills', 'pasta-diferente');
  fs.mkdirSync(d2); fs.writeFileSync(path.join(d2, 'SKILL.md'), '---\nname: outro-nome\n---\n');
  assert.equal(findSkill('outro-nome', T).dir, d2);
  assert.equal(findSkill('plugin:revisar', T).dir, dir);
  assert.equal(findSkill('../x', T), null);
});

// ---------------- plan ----------------
const PLAN = `# Plano: somar e subtrair

## Mudanças
1. **math.js**: adicionar \`sub\`.
2. **math.test.js** (novo): testes com \`node:test\`.
3. Ajustar \`src/util/format.ts:12\` se precisar.

## Verificação
Rodar \`npm test\` e depois:

\`\`\`bash
npm run lint
\`\`\`

\`\`\`js
const x = require('./nao-e-comando.js');
\`\`\`
Ver https://exemplo.com/docs/guia.md.
`;

test('planRefs: arquivos e comandos', () => {
  const r = planRefs(PLAN);
  for (const f of ['math.js', 'math.test.js', 'src/util/format.ts']) assert.ok(r.files.includes(f), f + ' em ' + r.files);
  assert.ok(!r.files.some((f) => /exemplo|guia|node:/.test(f)), r.files.join(','));
  assert.deepEqual(r.commands.sort(), ['npm run lint', 'npm test']);
});

test('planVsExecution: touched, untouched, outside the plan, commands', () => {
  const root = '/p';
  const acts = [
    { ts: 5, kind: 'edit', file: '/p/antes.js' },              // before the plan: ignored
    { ts: 20, kind: 'edit', file: '/p/math.js' },
    { ts: 21, kind: 'create', file: '/p/math.test.js' },
    { ts: 22, kind: 'edit', file: '/p/package.json' },         // outside the plan
    { ts: 23, kind: 'read', file: '/p/README.md' },            // a read outside the plan does not count
    { ts: 24, kind: 'bash', cmd: 'npm test 2>&1 | tail' },
    { ts: 25, kind: 'create', file: '/home/u/.claude/plans/x.md' },
  ];
  const c = planVsExecution(PLAN, acts, { root, from: 10, ignore: ['/home/u/.claude/plans/'] });
  const st = Object.fromEntries(c.files.map((f) => [f.ref, f.status]));
  assert.equal(st['math.js'], 'edited');
  assert.equal(st['math.test.js'], 'created');
  assert.equal(st['src/util/format.ts'], 'untouched');
  assert.deepEqual(c.extra, [{ file: 'package.json', status: 'edited' }]);
  assert.deepEqual(c.commands.map((x) => [x.cmd, x.ran]).sort(), [['npm run lint', false], ['npm test', true]]);
});

test('planVsExecution: a planned "npm run build" is not satisfied by another script', () => {
  const plan = '```bash\nnpm run build\n```\n';
  const ran = (cmd) => planVsExecution(plan, [{ ts: 1, kind: 'bash', cmd }]).commands[0].ran;
  assert.equal(ran('npm run lint'), false);
  assert.equal(ran('npm run build-docs'), false);
  assert.equal(ran('cd web && npm run build'), true);
  assert.equal(ran('cd web&&npm run build'), true);
  assert.equal(ran('npm run build 2>&1 | tail'), true);
  assert.equal(ran('npm run build -- --prod'), true);
  assert.equal(ran('npm run -s build'), true);
  assert.equal(ran('bash -c "npm run build"'), true);
  // the two-word fallback still accepts the same command with fewer flags
  const c = planVsExecution('Run `npm test -- --coverage` and `cargo run --release`', [
    { ts: 1, kind: 'bash', cmd: 'npm test' }, { ts: 2, kind: 'bash', cmd: 'cargo run' },
  ]).commands;
  assert.deepEqual(c.map((x) => x.ran), [true, true]);
});

test('planVsExecution: preserves flagged commands and matches package scripts by name', () => {
  const cases = [
    ['tsc --noEmit', 'tsc -p packages/other', false],
    ['node --version', 'node server.mjs', false],
    ['pytest -x', 'pytest tests/other.py', false],
    ['eslint --fix', 'eslint src', false],
    ['docker run -it ubuntu bash', 'docker run --rm -v a:b ubuntu bash', true],
    ['npm run build', 'npm run --prefix web build', true],
    ['tsc --noEmit', 'cd web && tsc --noEmit', true],
    ['node --version', 'node --version', true],
    ['pytest -x', 'pytest -x', true],
    ['eslint --fix', 'eslint --fix', true],
    ['npm run build', 'npm run --prefix=web build', true],
    ['npm run build', 'npm run lint -- build', false],
    ['npm run build', 'npm run lint build', false],
    ['npm run build', 'npm run --prefix build lint', false],
    ['npm run build', 'npm run --prefix build && echo build', false],
    ['npm run --prefix web build', 'npm run build', true],
    ['pnpm run build', 'pnpm run lint -- build', false],
    ['yarn run build', 'yarn run -s build', true],
    ['bun run build', 'bun run lint', false],
    ['npm -s run build', 'npm run lint', false],
    ['npm run build', 'npm -s run build', true],
    ['npm run build', 'npm --prefix web run build', true],
    ['npm run build', 'npm run -w web build', true],
    ['npm run build', 'npm run --workspace build lint', false],
    ['npm run build', 'npm run --userconfig build lint', false],
    ['npm run --prefix', 'npm run lint', false],
    ['npm run build', 'npm run --prefix "my build" lint', false],
    ['npm run build', 'npm run --prefix "my app" build', true],
    ['npm run build', 'npm run --prefix="build dir" lint', false],
    ['npm run build', 'npm run --prefix="my app" build', true],
  ];
  for (const [planned, actual, expected] of cases) {
    const plan = '```bash\n' + planned + '\n```';
    const result = planVsExecution(plan, [{ ts: 1, kind: 'bash', cmd: actual }]).commands;
    assert.equal(result.length, 1, planned);
    assert.equal(result[0].ran, expected, planned + ' vs ' + actual);
  }
});

test('planVsExecution: the very same command line always counts as run', () => {
  // options the matcher does not know must not turn an identical run into "not run"
  for (const cmd of ['pnpm run -r build', 'pnpm run --filter web build', 'npm run -ws build', 'npm run --loglevel error build', 'yarn run --cwd web build']) {
    const result = planVsExecution('```bash\n' + cmd + '\n```', [{ ts: 1, kind: 'bash', cmd }]).commands;
    assert.deepEqual(result, [{ cmd, ran: true }], cmd);
  }
  // and the unknown option still does not make another script count
  const other = planVsExecution('```bash\npnpm run -r build\n```', [{ ts: 1, kind: 'bash', cmd: 'pnpm run -r lint' }]).commands;
  assert.equal(other[0].ran, false);
});

// ---------------- transcript ----------------
const line = (o) => JSON.stringify(o) + '\n';
const asst = (id, content, extra = {}) => line({ type: 'assistant', isSidechain: false, message: { id, role: 'assistant', content }, ...extra });

test('WhyReader: texto antes de cada tool_use, incremental, com linha parcial', () => {
  const T = tmp();
  const f = path.join(T, 's.jsonl');
  fs.writeFileSync(f, [
    line({ type: 'session-owner' }),
    line({ type: 'user', message: { role: 'user', content: 'faça X' } }),
    asst('m1', [{ type: 'text', text: 'Vou ler o **math.js** para ver o estilo.' }]),
    asst('m1', [{ type: 'tool_use', id: 't1', name: 'Read', input: {} }]),
    line({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1' }] } }),
    asst('m2', [{ type: 'tool_use', id: 't2', name: 'Read', input: {} }]),
    asst('m2', [{ type: 'tool_use', id: 't3', name: 'Read', input: {} }]),
    line({ type: 'api-request-blob', content: [{ type: 'text', text: 'isto não é do assistente' }] }),
    asst('sub', [{ type: 'text', text: 'subagente' }, { type: 'tool_use', id: 'ts', name: 'Read' }], { isSidechain: true }),
  ].join(''));
  const r = new WhyReader(f);
  r.update();
  assert.equal(r.why.get('t1'), 'Vou ler o math.js para ver o estilo.');
  assert.equal(r.why.has('t2'), false, 't2 has no text of its own');
  assert.equal(r.why.has('ts'), false, 'subagente ignorado');
  // partial write: half a line, then the rest
  const next = asst('m3', [{ type: 'text', text: 'Agora rodo os testes, com chave sk-ant-abcdefghijklmnopqrstuvwxyz.' }]) + asst('m3', [{ type: 'tool_use', id: 't4', name: 'Bash' }]);
  fs.appendFileSync(f, next.slice(0, 40));
  r.update();
  assert.equal(r.why.has('t4'), false);
  fs.appendFileSync(f, next.slice(40));
  r.update();
  assert.match(r.why.get('t4'), /^Agora rodo os testes, com chave \[redacted\]\.$/);
  // a new request clears the pending text
  fs.appendFileSync(f, asst('m4', [{ type: 'text', text: 'sobra do turno' }]) + line({ type: 'user', message: { role: 'user', content: 'outro pedido' } }) + asst('m5', [{ type: 'tool_use', id: 't5', name: 'Read' }]));
  r.update();
  assert.equal(r.why.has('t5'), false);
});

test('WhyReader: chamadas paralelas da mesma mensagem dividem o texto', () => {
  const T = tmp();
  const f = path.join(T, 's.jsonl');
  fs.writeFileSync(f, asst('m', [{ type: 'text', text: 'Leio os dois arquivos.' }]) + asst('m', [{ type: 'tool_use', id: 'a' }]) + asst('m', [{ type: 'tool_use', id: 'b' }]));
  const r = new WhyCache().get(f);
  assert.equal(r.why.get('a'), 'Leio os dois arquivos.');
  assert.equal(r.why.get('b'), 'Leio os dois arquivos.');
});

test('WhyReader: where each edit landed, moved by the edits that came after', () => {
  const hunks = leanPatch([{ oldStart: 3, oldLines: 4, newStart: 3, newLines: 6, lines: [' a', ' b', '-c', '+C1', '+C2', '+C3', ' d', '\\ No newline at end of file'] }]);
  assert.deepEqual(hunks, [{ o: 3, n: 3, ops: '  -+++ ' }]);
  assert.equal(firstChange(hunks[0]), 5);
  assert.equal(mapLine(hunks, 2), 2, 'before the hunk');
  assert.equal(mapLine(hunks, 4), 4, 'context line');
  assert.equal(mapLine(hunks, 5), 5, 'removed line → what took its place');
  assert.equal(mapLine(hunks, 6), 8, 'context after the change');
  assert.equal(mapLine(hunks, 40), 42, 'after the hunk');
  assert.equal(leanPatch([{ oldStart: 'x', newStart: 1, lines: [] }]), null);

  const T = tmp();
  const f = path.join(T, 's.jsonl');
  const res = (tid, filePath, patch, extra = {}) => line({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: tid, content: 'SECRET-CONTENT' }] }, toolUseResult: { filePath, structuredPatch: patch, originalFile: 'SECRET-CONTENT', ...extra } });
  const h = (oldStart, newStart, ops) => ({ oldStart, newStart, lines: [...ops].map((c) => c + 'SECRET-CONTENT') });
  fs.writeFileSync(f,
    res('e1', '/p/a.js', [h(50, 50, '   +   ')])             // line 53
    + res('e2', '/p/a.js', [h(10, 10, '   ++++   ')])        // line 13, pushes e1 down by 4
    + res('e3', '/p/a.js', [h(30, 30, '   --   ')])          // line 33, pulls e1 up by 2
    + res('w1', '/p/new.js', [], { type: 'create' })
    + line({ type: 'user', isSidechain: true, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'sub' }] }, toolUseResult: { filePath: '/p/a.js', structuredPatch: [h(1, 1, '+')] } })
    + line({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'err' }] }, toolUseResult: 'Error: nope' }));
  const r = new WhyCache().get(f);
  assert.deepEqual(r.spotsJSON(), { '/p/a.js': [{ tid: 'e1', line: 55 }, { tid: 'e2', line: 13 }, { tid: 'e3', line: 33 }], '/p/new.js': [{ tid: 'w1', line: 1 }] });
  assert.ok(!JSON.stringify(r.spotsJSON()).includes('SECRET'), 'no file content is kept');
  // a patch that cannot be followed drops the positions of that file
  fs.appendFileSync(f, res('e4', '/p/a.js', [{ oldStart: null, newStart: 1, lines: [] }]));
  r.update();
  assert.equal(r.spots.has('/p/a.js'), false);
});

test('summarize: corta em ~240 sem partir palavra', () => {
  const s = summarize(['palavra '.repeat(80)]);
  assert.ok(s.length <= 240 && s.endsWith('…'), s.length);
});

test('safeTranscript: only .jsonl inside ~/.claude; guessed only in projects/', () => {
  const T = tmp();
  const home = path.join(T, '.claude');
  fs.mkdirSync(path.join(home, 'projects', 'x'), { recursive: true });
  const ok = path.join(home, 'projects', 'x', 's.jsonl'); fs.writeFileSync(ok, '');
  const other = path.join(home, 'outro.jsonl'); fs.writeFileSync(other, '');
  const fora = path.join(T, 'fora.jsonl'); fs.writeFileSync(fora, '');
  fs.symlinkSync(fora, path.join(home, 'projects', 'x', 'link.jsonl'));
  assert.equal(safeTranscript(ok, home), ok);
  assert.equal(safeTranscript(other, home), other);
  assert.equal(safeTranscript(other, home, { guessed: true }), null);
  assert.equal(safeTranscript(fora, home), null);
  assert.equal(safeTranscript(path.join(home, 'projects', 'x', 'link.jsonl'), home), null, 'symlink para fora');
  assert.equal(safeTranscript(path.join(home, 'projects', 'x', '..', '..', '..', 'fora.jsonl'), home), null, '../');
  assert.equal(safeTranscript('/etc/passwd', home), null);
  assert.equal(safeTranscript('relativo.jsonl', home), null);
});

test('guessTranscript: mesma regra de pasta do Claude Code', () => {
  assert.equal(projectSlug('/private/tmp/claude-501/agent-watch-test/demo'), '-private-tmp-claude-501-agent-watch-test-demo');
  assert.equal(guessTranscript('/h/.claude', '/home/a/projects/my-app', '00000000-1111-4222-8333-444444444444'), '/h/.claude/projects/-home-a-projects-my-app/00000000-1111-4222-8333-444444444444.jsonl');
  assert.equal(guessTranscript('/h/.claude', '/x', '../../etc'), null);
});

// ---------------- putting it together ----------------
test('computeInsights: tags, warning only after Stop, plan vs execution', () => {
  const { T, dir } = fixture();
  const s = newSummary();
  let t = 0;
  const ev = (o) => learnEvent(s, { ts: new Date(1e12 + (t++) * 1000).toISOString(), cwd: T, proj: T, ...o });
  ev({ ev: 'PreToolUse', tool: 'ExitPlanMode', tid: 'p1', plan: 'Editar `docs/estilo.md` e rodar `npm test`.' });
  ev({ ev: 'PostToolUse', tool: 'ExitPlanMode', tid: 'p1', ok: true, plan: 'Editar `docs/estilo.md` e rodar `npm test`.' });
  ev({ ev: 'PostToolUse', tool: 'Skill', tid: 's1', target: 'revisar', ok: true });
  ev({ ev: 'PostToolUse', tool: 'Read', tid: 'r1', file: path.join(dir, 'references/a.md'), ok: true });
  ev({ ev: 'PostToolUse', tool: 'Read', tid: 'r2', file: 'docs/estilo.md', ok: true });
  ev({ ev: 'PostToolUse', tool: 'Edit', tid: 'e1', file: path.join(T, 'outro.md'), ok: true });
  let ins = computeInsights(s, { claudeHome: T, sid: 'x', withWhy: false });
  assert.deepEqual(ins.tags.r1, [{ kind: 'ref', skill: 'revisar', cited: true }]);
  assert.deepEqual(ins.tags.r2, [{ kind: 'cited', skill: 'revisar' }]);
  assert.equal(ins.warnings.length, 0, 'sem Stop ainda: sem aviso');
  assert.equal(ins.plans[0].state, 'approved');
  assert.equal(ins.plans[0].cmp.files[0].status, 'read');
  assert.deepEqual(ins.plans[0].cmp.extra, [{ file: 'outro.md', status: 'edited' }]);
  ev({ ev: 'Stop' });
  ins = computeInsights(s, { claudeHome: T, sid: 'x', withWhy: false });
  assert.deepEqual(ins.warnings.map((w) => w.ref), ['references/b.md']);
});

test('hook.mjs and lib/redact.mjs have the same secret rules', () => {
  const block = (f) => { const s = fs.readFileSync(path.join(HERE, '..', f), 'utf8'); return s.slice(s.indexOf('const SECRET_RULES'), s.indexOf('// ---- end of rules')); };
  assert.equal(block('hook.mjs'), block('lib/redact.mjs'));
});

// ---------------- map (system-map.json) ----------------
import { validateMap, parseMap, servicePrefixes, serviceFor, layoutMap, sessionOverlay, findMap, findProjects, starterMap, driftHints, mapForSession, readAgentsDoc, createMap } from '../lib/sysmap.mjs';

const MAP = {
  name: 'teste',
  services: [
    { id: 'store', name: 'Loja', path: 'app/', kind: 'frontend' },
    { id: 'chat', name: 'Chat', path: ['app/chat/', 'app/lib/chat.ts'], kind: 'frontend' },
    { id: 'api', name: 'API', path: 'api', kind: 'backend', contract: 'api/openapi.yaml' },
    { id: 'db', name: 'Banco', path: 'infra/db.sql', kind: 'data' },
  ],
  links: [
    { from: 'store', to: 'api', type: 'http', label: 'GET /x' },
    { from: 'chat', to: 'api', type: 'event' },
    { from: 'api', to: 'db', type: 'db' },
    { from: 'store', to: 'db', type: 'other' },
  ],
};

test('validateMap: a valid map passes and normalizes path into a list', () => {
  const { errors, map } = validateMap(MAP);
  assert.deepEqual(errors, []);
  assert.equal(map.services.length, 4);
  assert.deepEqual(map.services.find((s) => s.id === 'api').paths, ['api']);
  assert.deepEqual(map.services.find((s) => s.id === 'store').paths, ['app']);
  assert.equal(map.links.length, 4);
});

test('validateMap: ids repetidos, links para id inexistente, campos e tipos errados', () => {
  const bad = structuredClone(MAP);
  bad.services.push({ id: 'store', name: 'Outra loja', path: 'x/', kind: 'frontend' });
  bad.services.push({ id: 'w', name: 'W', path: '../fora', kind: 'robo', extra: 1 });
  bad.services.push({ id: 'abs', name: 'Abs', path: '/etc/passwd', kind: 'infra' });
  bad.links.push({ from: 'store', to: 'nao-existe', type: 'http' });
  bad.links.push({ from: 'api', to: 'api', type: 'http' });
  bad.links.push({ from: 'api', to: 'store', type: 'telepatia' });
  bad.servicos = [];
  const { errors, map } = validateMap(bad);
  const has = (where, re) => assert.ok(errors.some((e) => e.where === where && re.test(e.msg)), `${where} ~ ${re}: ${JSON.stringify(errors)}`);
  has('services[4].id', /repeated/);
  has('services[5].path', /leaves the system-map/);
  has('services[5].kind', /one of/);
  has('services[5].extra', /unknown/);
  has('services[6].path', /relative/);
  has('links[4].to', /is not the id/);
  has('links[5]', /itself/);
  has('links[6].type', /one of/);
  has('servicos', /unknown/);
  assert.ok(errors.every((e) => typeof e.code === 'string' && e.msg), 'every error carries a code for the UI');
  assert.deepEqual(errors.find((e) => e.where === 'services[4].id').params, { id: 'store' });
  // what is valid stays (the tab draws the rest)
  assert.deepEqual(map.services.map((s) => s.id), ['store', 'chat', 'api', 'db']);
  assert.equal(map.links.length, 4);
});

test('validateMap/parseMap: wrong format and broken JSON become errors, not exceptions', () => {
  assert.ok(validateMap(null).errors.length);
  assert.ok(validateMap([]).errors.length);
  assert.match(validateMap({ services: [] }).errors[0].msg, /empty/);
  const r = parseMap('{\n  "services": [,]\n}');
  assert.match(r.errors[0].msg, /invalid JSON/);
  assert.equal(r.map.services.length, 0);
  assert.match(validateMap({ services: [{ id: 'a', name: 'A', path: 'a', kind: 'data', agents_md: 'a/notas.txt' }] }).errors[0].msg, /\.md/);
});

test('serviceFor: prefixo mais longo, arquivo exato, nada de prefixo parcial de nome', () => {
  const { map } = validateMap(MAP);
  const pre = servicePrefixes(map.services, '/p');
  assert.equal(serviceFor('/p/app/routes/x.tsx', pre), 'store');
  assert.equal(serviceFor('/p/app/chat/Widget.tsx', pre), 'chat');
  assert.equal(serviceFor('/p/app/lib/chat.ts', pre), 'chat');
  assert.equal(serviceFor('/p/app/lib/chat.tsx', pre), 'store', 'chat.tsx is not chat.ts');
  assert.equal(serviceFor('/p/api', pre), 'api');
  assert.equal(serviceFor('/p/apis/x.go', pre), null, 'apis/ is not api/');
  assert.equal(serviceFor('/p/infra/db.sql', pre), 'db');
  assert.equal(serviceFor('/p/README.md', pre), null);
  assert.equal(serviceFor('/outro/app/x', pre), null);
});

test('serviceFor: map folder with a symlink (/tmp vs /private/tmp)', () => {
  const T = tmp();
  fs.mkdirSync(path.join(T, 'real', 'app'), { recursive: true });
  fs.symlinkSync(path.join(T, 'real'), path.join(T, 'link'));
  const pre = servicePrefixes([{ id: 's', paths: ['app'] }], path.join(T, 'link'));
  assert.equal(serviceFor(path.join(T, 'real', 'app', 'a.ts'), pre), 's');
  assert.equal(serviceFor(path.join(T, 'link', 'app', 'a.ts'), pre), 's');
});

test('layoutMap: layers follow the links, no overlap, a cycle does not hang, loose nodes at the bottom', () => {
  const { map } = validateMap({ ...MAP, services: [...MAP.services, { id: 'solto', name: 'Solto', path: 'z', kind: 'worker' }], links: [...MAP.links, { from: 'db', to: 'store', type: 'other' }] });
  const L = layoutMap(map.services, map.links);
  const n = Object.fromEntries(L.nodes.map((x) => [x.id, x]));
  assert.ok(n.store.layer < n.api.layer && n.api.layer < n.db.layer || L.edges.some((e) => e.back), 'ordem das camadas');
  assert.equal(n.solto.layer, null);
  assert.ok(n.solto.y > Math.max(n.store.y, n.api.y, n.db.y, n.chat.y), 'solto fica embaixo');
  for (const a of L.nodes) for (const b of L.nodes) if (a !== b) assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `${a.id} × ${b.id} overlap`);
  assert.equal(L.edges.length, map.links.length);
  assert.ok(L.edges.every((e) => e.points.length >= 2 && e.label.length === 2));
  assert.equal(L.edges.filter((e) => e.back).length, 1, 'o ciclo vira uma aresta de volta');
  assert.ok(L.width > 0 && L.height > 0);
  // a long edge (store → db, 2 layers) routes around the cards
  const long = L.edges.find((e) => e.from === 'store' && e.to === 'db');
  assert.ok(long.points.length > 2, 'a long edge gets intermediate points');
});

test('layoutMap: loose only (no-map mode) and empty', () => {
  const svcs = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, kind: id === 'a' ? 'frontend' : 'backend' }));
  const L = layoutMap(svcs, []);
  assert.equal(L.edges.length, 0);
  assert.equal(new Set(L.nodes.map((x) => `${x.x},${x.y}`)).size, 5);
  assert.equal(L.nodes[0].id, 'a');
  const E = layoutMap([], []);
  assert.deepEqual(E.nodes, []);
});

test('layoutMap: barycenter removes an avoidable crossing', () => {
  const svcs = ['a', 'b', 'x', 'y'].map((id) => ({ id, kind: 'backend' }));
  const L = layoutMap(svcs, [{ from: 'a', to: 'y' }, { from: 'b', to: 'x' }]);
  assert.equal(L.crossings, 0);
});

test('sessionOverlay: counters, last action, path without consecutive repeats, outside the map', () => {
  const { map } = validateMap(MAP);
  const pre = servicePrefixes(map.services, '/p');
  const acts = [
    { ts: 1, kind: 'read', file: '/p/app/a.tsx' },
    { ts: 2, kind: 'read', file: '/p/app/b.tsx' },
    { ts: 3, kind: 'read', file: '/p/app/chat/c.tsx' },
    { ts: 4, kind: 'edit', file: '/p/api/h.go' },
    { ts: 5, kind: 'create', file: '/p/api/novo.go' },
    { ts: 6, kind: 'read', file: '/p/README.md' },
    { ts: 7, kind: 'read', file: '/fora/x' },
    { ts: 8, kind: 'bash', cwd: '/p/api', cmd: 'go test' },
    { ts: 9, kind: 'bash', cwd: '/p', cmd: 'ls' },
  ];
  const o = sessionOverlay(acts, pre, { mapDir: '/p' });
  assert.equal(o.nodes.store.reads, 2);
  assert.equal(o.nodes.chat.reads, 1);
  assert.equal(o.nodes.api.edits, 2);
  assert.equal(o.nodes.api.creates, 1);
  assert.equal(o.nodes.api.bash, 1);
  assert.equal(o.latest.id, 'api');
  assert.deepEqual(o.path.map((p) => [p.n, p.id]), [[1, 'store'], [2, 'chat'], [3, 'api']]);
  assert.deepEqual(o.unmapped.map((u) => u.path), ['/p/README.md'], 'only what is inside the map folder');
  assert.ok(o.nodes.api.files.find((f) => f.path === '/p/api/novo.go').created);
});

test('findMap, findProjects, starterMap, drift, mapForSession, readAgentsDoc, createMap', () => {
  const T = tmp();
  const parent = path.join(T, 'empresa');
  for (const d of ['front', 'api', 'novo', 'docs', 'node_modules/x']) fs.mkdirSync(path.join(parent, d), { recursive: true });
  fs.writeFileSync(path.join(parent, 'front', 'package.json'), JSON.stringify({ dependencies: { react: '18' } }));
  fs.writeFileSync(path.join(parent, 'api', 'go.mod'), 'module api\n');
  fs.writeFileSync(path.join(parent, 'novo', 'pyproject.toml'), '');
  fs.writeFileSync(path.join(parent, 'api', 'AGENTS.md'), '# API\n\n<script>x</script>\n');
  // no map: folders mode
  const projects = findProjects(parent);
  assert.deepEqual(projects.map((p) => [p.name, p.kind]), [['api', 'backend'], ['front', 'frontend'], ['novo', 'backend']]);
  const fb = mapForSession({ root: parent, actions: [{ ts: 1, kind: 'read', file: path.join(parent, 'front', 'x.ts') }] });
  assert.equal(fb.mode, 'fallback');
  assert.equal(fb.services.length, 3);
  assert.equal(fb.overlay.nodes.front.reads, 1);
  assert.deepEqual(validateMap(JSON.parse(fb.starter)).errors, [], 'the starter map is valid');
  assert.equal(fb.target, path.join(parent, 'system-map.json'));
  assert.deepEqual(validateMap(starterMap(path.join(T, 'vazio'), [])).errors, [], 'no folders: one "." service');
  // creates (system-map.json only, valid only, only if it does not exist)
  assert.throws(() => createMap(parent, '{"services": []}'), /error/);
  assert.throws(() => createMap(parent, '{'), /error/);
  const map = { name: 'Empresa', services: [
    { id: 'front', name: 'Front', path: 'front/', kind: 'frontend' },
    { id: 'api', name: 'API', path: 'api/', kind: 'backend' },
    { id: 'velho', name: 'Velho', path: 'sumiu/', kind: 'backend' },
  ], links: [{ from: 'front', to: 'api', type: 'http' }] };
  const r = createMap(parent, JSON.stringify(map));
  assert.equal(r.path, path.join(parent, 'system-map.json'));
  assert.throws(() => createMap(parent, JSON.stringify(map)), (e) => e.code === 'file.exists' && /already exists/.test(e.message));
  // a session opened inside a child repo finds the map one folder up
  assert.equal(findMap(path.join(parent, 'api')).up, 1);
  assert.equal(findMap(path.join(parent, 'api', 'a', 'b'), 2), null, 'three folders up no longer counts');
  const m = mapForSession({ root: path.join(parent, 'api'), actions: [
    { ts: 1, kind: 'read', file: path.join(parent, 'front', 'x.ts') },
    { ts: 2, kind: 'edit', file: path.join(parent, 'api', 'main.go') },
    { ts: 3, kind: 'read', file: path.join(parent, 'docs', 'leia.md') },
  ] });
  assert.equal(m.mode, 'map'); assert.equal(m.up, 1); assert.deepEqual(m.errors, []);
  assert.deepEqual(m.overlay.path.map((p) => p.id), ['front', 'api']);
  assert.deepEqual(m.drift.projects.map((p) => p.name), ['novo']);
  assert.deepEqual(m.drift.missing, [{ id: 'velho', path: 'sumiu' }]);
  assert.deepEqual(m.drift.folders, ['docs']);
  assert.deepEqual(m.overlay.unmapped.map((u) => u.path), [path.join(parent, 'docs', 'leia.md')]);
  const api = m.services.find((s) => s.id === 'api');
  assert.ok(api.agents && api.agents.implicit && api.agents.exists, 'AGENTS.md found in the service folder');
  const doc = readAgentsDoc({ root: path.join(parent, 'api'), actions: [] }, 'api');
  assert.equal(doc.status, 200); assert.match(doc.body.content, /^# API/);
  assert.equal(readAgentsDoc({ root: path.join(parent, 'api'), actions: [] }, 'front').status, 404);
  // agents_md pointing (via link) outside the map folder is refused
  fs.writeFileSync(path.join(T, 'segredo.md'), 'SEGREDO');
  fs.symlinkSync(path.join(T, 'segredo.md'), path.join(parent, 'front', 'AGENTS.md'));
  const leak = readAgentsDoc({ root: parent, actions: [] }, 'front');
  assert.equal(leak.status, 403); assert.ok(!JSON.stringify(leak).includes('SEGREDO'));
  // broken map: errors, no exception
  fs.writeFileSync(path.join(parent, 'system-map.json'), '{"services": [{"id": "a"}]}');
  const broken = mapForSession({ root: parent, actions: [] });
  assert.equal(broken.mode, 'map'); assert.ok(broken.errors.length >= 3); assert.equal(broken.services.length, 0);
});

test('examples/demo-shop/system-map.json is valid and maps paths to services', () => {
  const { errors, map } = parseMap(fs.readFileSync(path.join(HERE, '..', 'examples', 'demo-shop', 'system-map.json'), 'utf8'));
  assert.deepEqual(errors, []);
  assert.equal(map.services.length, 6);
  assert.ok(map.services.some((s) => s.id === 'payments' && s.kind === 'external'));
  const pre = servicePrefixes(map.services, '/f');
  assert.equal(serviceFor('/f/web/src/cart.ts', pre), 'web');
  assert.equal(serviceFor('/f/api/src/orders.ts', pre), 'api');
  assert.equal(serviceFor('/f/api/src/db/schema.sql', pre), 'db', 'the most specific path wins');
  assert.equal(serviceFor('/f/infra/queue.yaml', pre), 'queue');
  assert.equal(serviceFor('/f/worker/src/send-receipt.ts', pre), 'worker');
  assert.equal(serviceFor('/f/payments-stub/server.mjs', pre), 'payments');
  assert.equal(serviceFor('/f/docs/style.md', pre), null);
});

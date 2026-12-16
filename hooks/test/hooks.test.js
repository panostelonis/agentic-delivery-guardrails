'use strict';

/*
 * Regression suite for the guardrail hooks. Each test runs the real hook as Claude Code would:
 * a JSON event on stdin, then asserts the exit code (2 = blocked, 0 = allowed) and the message.
 * Projects are throwaway temp folders, so a repo's own .claude/guardrails.json never leaks in.
 * Requires node:test (Node 18+). The hooks themselves are dependency-free.
 */

const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const HOOKS = path.join(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'guardrails-hooks-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

function project(name, config) {
  const dir = path.join(tmp, name);
  fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
  if (config) fs.writeFileSync(path.join(dir, '.claude', 'guardrails.json'), JSON.stringify(config));
  return dir;
}

function run(hook, event, env = {}) {
  const clean = { ...process.env };
  for (const k of Object.keys(clean)) if (k.startsWith('GUARDRAILS_') || k === 'CLAUDE_PROJECT_DIR') delete clean[k];
  const r = spawnSync(process.execPath, [path.join(HOOKS, hook)], {
    input: JSON.stringify(event),
    env: { ...clean, GUARDRAILS_STATE_DIR: tmp, ...env },
    encoding: 'utf8',
  });
  return { code: r.status, err: r.stderr, out: r.stdout };
}

const plain = project('plain');
const bash = (command, cwd = plain) => ({ tool_name: 'Bash', tool_input: { command }, cwd });
const edit = (file_path, cwd = plain, tool_name = 'Edit') => ({ tool_name, tool_input: { file_path }, cwd });

// ---- protect-paths: guardrails 4 and 6 -------------------------------------------------------------

test('protect-paths blocks file-tool writes to migrations, CI and env files', () => {
  for (const f of ['db/migrations/20260101_add_col.sql', '.github/workflows/ci.yml', '.env', 'config/.env.production', 'infra/main.tf']) {
    const r = run('protect-paths.js', edit(path.join(plain, f), plain, 'Write'));
    assert.strictEqual(r.code, 2, f);
    assert.match(r.err, /protected path/);
  }
});

test('protect-paths allows ordinary source files', () => {
  for (const f of ['src/app.ts', 'docs/migrations-guide.md', 'env.ts']) {
    assert.strictEqual(run('protect-paths.js', edit(path.join(plain, f))).code, 0, f);
  }
});

test('protect-paths blocks shell writes to a protected path, allows reads', () => {
  assert.strictEqual(run('protect-paths.js', bash('echo "ALTER TABLE x" > db/migrations/002.sql')).code, 2);
  assert.strictEqual(run('protect-paths.js', bash("sed -i 's/a/b/' .github/workflows/ci.yml")).code, 2);
  assert.strictEqual(run('protect-paths.js', bash('cat db/migrations/002.sql')).code, 0);
  assert.strictEqual(run('protect-paths.js', bash('git diff -- .env')).code, 0);
});

test('protect-paths: a repo config replaces the default list', () => {
  const own = project('own-paths', { protectedPaths: ['payments/**'] });
  assert.strictEqual(run('protect-paths.js', edit(path.join(own, 'payments/ledger.ts'), own)).code, 2);
  assert.strictEqual(run('protect-paths.js', edit(path.join(own, 'db/migrations/1.sql'), own)).code, 0);
});

test('protect-paths: human override comes from the session environment, not the command', () => {
  const f = edit(path.join(plain, 'db/migrations/1.sql'));
  assert.strictEqual(run('protect-paths.js', f, { GUARDRAILS_ALLOW_PROTECTED: '1' }).code, 0);
  assert.strictEqual(run('protect-paths.js', bash('GUARDRAILS_ALLOW_PROTECTED=1 cp x db/migrations/1.sql')).code, 2);
});

// ---- gate-commands: guardrail 1 ----------------------------------------------------------------------

test('gate-commands blocks merges and pushes to protected branches', () => {
  for (const c of [
    'gh pr merge 42 --squash',
    'az repos pr update --id 7 --status completed',
    'git push origin main',
    'git push --force origin HEAD:main',
    'git push origin feature/x:refs/heads/develop',
  ]) {
    const r = run('gate-commands.js', bash(c));
    assert.strictEqual(r.code, 2, c);
    assert.match(r.err, /guardrail 1/);
  }
});

test('gate-commands allows feature-branch pushes and PR creation', () => {
  for (const c of ['git push -u origin feature/x', 'gh pr create --fill', 'git push origin fix/main-menu', 'git merge origin/main']) {
    assert.strictEqual(run('gate-commands.js', bash(c)).code, 0, c);
  }
});

test('gate-commands merge override', () => {
  assert.strictEqual(run('gate-commands.js', bash('gh pr merge 42'), { GUARDRAILS_ALLOW_MERGE: '1' }).code, 0);
});

// ---- gate-commands: guardrail 6 (production) ----------------------------------------------------------

const prod = project('prod', { prodPatterns: ['prod-db\\.example\\.com', '--context\\s+prod\\b'] });

test('gate-commands prod gate is off until patterns are configured', () => {
  assert.strictEqual(run('gate-commands.js', bash('psql -h prod-db.example.com')).code, 0);
});

test('gate-commands blocks configured production targets', () => {
  assert.strictEqual(run('gate-commands.js', bash('psql -h prod-db.example.com -c "select 1"', prod)).code, 2);
  assert.strictEqual(run('gate-commands.js', bash('kubectl --context prod rollout restart deploy/api', prod)).code, 2);
  assert.strictEqual(run('gate-commands.js', bash('kubectl --context staging get pods', prod)).code, 0);
});

test('gate-commands known limit: a mention is blocked like a use (fails closed)', () => {
  // Matching on command text cannot tell "connect to prod" from "write the word prod into a file".
  const r = run('gate-commands.js', bash("sed -i 's/HOST/prod-db.example.com/' docs/runbook.md", prod));
  assert.strictEqual(r.code, 2);
  assert.match(r.err, /rephrase/);
});

// ---- context-guard: cost --------------------------------------------------------------------------

function transcript(name, tokens) {
  const f = path.join(tmp, name + '.jsonl');
  const line = (t, extra = {}) => JSON.stringify({ type: 'assistant', ...extra, message: { model: 'm', usage: { input_tokens: 10, cache_read_input_tokens: t - 10, cache_creation_input_tokens: 0 } } });
  // A later sidechain (subagent) entry must be ignored: only the main conversation counts.
  fs.writeFileSync(f, [line(tokens), line(999999, { isSidechain: true })].join('\n') + '\n');
  return f;
}
const prompt = (tp, session_id) => ({ hook_event_name: 'UserPromptSubmit', transcript_path: tp, session_id, cwd: plain });

test('context-guard stays quiet under the threshold', () => {
  assert.strictEqual(run('context-guard.js', prompt(transcript('small', 150000), 's-small')).out, '');
});

test('context-guard warns once per level, ignoring subagent usage', () => {
  const tp = transcript('big', 230000);
  const first = run('context-guard.js', prompt(tp, 's-big'));
  assert.match(JSON.parse(first.out).systemMessage, /230k tokens \(over 200k\)/);
  assert.strictEqual(run('context-guard.js', prompt(tp, 's-big')).out, '');
  const bigger = run('context-guard.js', prompt(transcript('bigger', 310000), 's-big'));
  assert.match(JSON.parse(bigger.out).systemMessage, /over 300k/);
});

test('context-guard threshold is configurable', () => {
  const low = project('low', { contextWarnAt: 50000, contextStep: 50000 });
  const r = run('context-guard.js', { ...prompt(transcript('mid', 60000), 's-low'), cwd: low });
  assert.match(JSON.parse(r.out).systemMessage, /over 50k/);
});

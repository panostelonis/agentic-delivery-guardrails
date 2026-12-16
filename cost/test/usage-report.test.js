'use strict';

/*
 * Regression suite for usage-report. A throwaway projects folder holds hand-built session files with known
 * contents, including the traps: a usage record repeated for several content blocks, a subagent file, a synthetic
 * record, a model missing from the price table, and a record from another month. Every expected number below was
 * computed by hand from those records (worked out in the comments), so a change in counting or weighting fails here.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { collect, summarise, loadPrices } = require('../usage-report');

const PRICES = loadPrices(path.join(__dirname, '..', 'prices.json'));
let root;

const rec = (id, req, model, usage, ts = '2026-11-10T10:00:00Z') =>
  JSON.stringify({ type: 'assistant', timestamp: ts, requestId: req, message: { id, model, usage } });

before(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-report-'));
  const proj = path.join(root, 'some-project');
  fs.mkdirSync(path.join(proj, 'session-1', 'subagents'), { recursive: true });
  const m1 = rec('m1', 'r1', 'claude-opus-5-5', { input_tokens: 10, cache_creation_input_tokens: 1000, cache_read_input_tokens: 9000, output_tokens: 100 });
  fs.writeFileSync(path.join(proj, 'session-1.jsonl'), [
    m1, m1, m1, // one response, three content blocks: must count once
    rec('m2', 'r2', 'claude-opus-5-5', { input_tokens: 0, cache_creation_input_tokens: 500, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 500 }, cache_read_input_tokens: 20000, output_tokens: 200 }),
    rec('x1', 'rx', '<synthetic>', { input_tokens: 0, cache_read_input_tokens: 999999, output_tokens: 0 }),
    rec('u1', 'ru', 'mystery-model-1', { input_tokens: 0, cache_read_input_tokens: 400, output_tokens: 0 }),
    rec('o1', 'ro', 'claude-opus-5-5', { input_tokens: 5, cache_read_input_tokens: 1000, output_tokens: 10 }, '2026-10-02T09:00:00Z'),
    '{"type":"user","message":{"content":"not a usage record"}}',
    '{ broken json "usage"',
  ].join('\n') + '\n');
  fs.writeFileSync(path.join(proj, 'session-1', 'subagents', 'agent-a.jsonl'),
    rec('s1', 'rs', 'claude-haiku-5-5', { input_tokens: 100, cache_read_input_tokens: 1000, output_tokens: 50 }) + '\n');
});
after(() => fs.rmSync(root, { recursive: true, force: true }));

const nov = () => summarise(collect({ root, since: '2026-11', until: '2026-11' }, PRICES))['2026-11'];

test('duplicates count once, synthetic records are skipped', () => {
  // m1 (once), m2, u1, s1 = 4 requests; the repeated m1 lines and x1 add nothing.
  assert.strictEqual(nov().requests, 4);
});

test('token totals and shares', () => {
  const s = nov();
  // input 10+0+0+100=110; cache writes 1000+500=1500; reads 9000+20000+400+1000=30400; output 100+200+0+50=350.
  assert.deepStrictEqual(s.tokens, { input: 110, cacheWrite: 1500, cacheRead: 30400, output: 350, total: 32360 });
  assert.deepStrictEqual(s.tokenShare, { input: 0.3, cacheWrite: 4.6, cacheRead: 93.9, output: 1.1 });
});

test('cost shares are weighted per model, and differ from token shares', () => {
  // Units of $/M x tokens. Opus 5.5 (input 4, output 20, read 0.05x, write 1.25x / 2x):
  //   m1: input 40, write 1000*4*1.25=5000, read 9000*4*0.05=1800, output 2000
  //   m2: write 500*4*2=4000 (1-hour), read 20000*4*0.05=4000, output 4000
  // Haiku 5.5 (input 0.1, output 0.5, read 0.1x): s1: input 10, read 10, output 25
  // u1 is unpriced and stays out of cost. Totals: input 50, writes 9000, reads 5810, output 6025 = 20885.
  assert.deepStrictEqual(nov().costShare, { input: 0.2, cacheWrite: 43.1, cacheRead: 27.8, output: 28.8, context: 70.9 });
});

test('unpriced models are listed, not guessed', () => {
  assert.deepStrictEqual(nov().unpricedTokens, { 'mystery-model-1': 400 });
});

test('subagent share and main-session context per turn', () => {
  const s = nov();
  // subagent tokens 1150 of 32360 = 3.55% -> 3.6
  assert.strictEqual(s.subagentTokenShare, 3.6);
  // main-session contexts (input + writes + reads): u1 400, m1 10010, m2 20500 -> average 10303, p90 = 20500
  assert.deepStrictEqual(s.contextPerTurn, { average: 10303, p90: 20500 });
});

test('month filter and the CLI', () => {
  const all = summarise(collect({ root }, PRICES));
  assert.deepStrictEqual(Object.keys(all), ['2026-10', '2026-11']);
  assert.strictEqual(all['2026-10'].requests, 1);
  const out = execFileSync(process.execPath, [path.join(__dirname, '..', 'usage-report.js'), '--root', root, '--since', '2026-11'], { encoding: 'utf8' });
  assert.match(out, /2026-11 {2}4 requests/);
  assert.match(out, /share of cost: {3}cache reads 27\.8%/);
  assert.match(out, /unpriced models .*mystery-model-1/);
  const json = JSON.parse(execFileSync(process.execPath, [path.join(__dirname, '..', 'usage-report.js'), '--root', root, '--json'], { encoding: 'utf8' }));
  assert.strictEqual(json['2026-11'].costShare.context, 70.9);
});

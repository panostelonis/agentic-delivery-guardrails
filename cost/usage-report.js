#!/usr/bin/env node
'use strict';

// usage-report — where your Claude Code tokens and cost actually go, from the session files on your own disk.
//
//   node cost/usage-report.js                         # all months under ~/.claude/projects
//   node cost/usage-report.js --since 2026-11 --until 2026-11
//   node cost/usage-report.js --root <dir> --json     # another folder, machine-readable output
//   node cost/usage-report.js --prices my-prices.json # your own price table (see prices.json)
//
// What it counts, per month: the four token kinds (uncached input, cache writes, cache reads, output), their share
// of tokens and of cost, main session vs subagents, and context size per turn (average and p90, main session only).
//
// Two traps it handles on purpose:
//  1. Duplicates. A session file repeats the same usage record for several content blocks of one response.
//     Counting lines overcounts (2.5x on one real session). Records are de-duplicated by message id + request id.
//  2. Token share is not cost share. Cache reads are most of the tokens but cost a fraction of fresh input, and that
//     fraction differs by model. Cost shares are weighted per model from prices.json. A model missing from the
//     table is counted in tokens and listed as unpriced, never silently priced.
//
// Shares only, no dollar totals: list prices aren't what a subscription bills.

const fs = require('fs');
const os = require('os');
const path = require('path');

function parseArgs(argv) {
  const a = { root: path.join(os.homedir(), '.claude', 'projects'), since: null, until: null, json: false, prices: path.join(__dirname, 'prices.json') };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--json') a.json = true;
    else if (['--root', '--since', '--until', '--prices'].includes(k)) a[k.slice(2)] = argv[++i];
    else if (k === '-h' || k === '--help') { a.help = true; }
    else throw new Error(`unknown argument: ${k}`);
  }
  return a;
}

function loadPrices(file) {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  return raw.models;
}

// Longest matching key wins, so "claude-opus-5-5" beats "claude-opus-5".
function priceFor(model, prices) {
  let best = null;
  for (const key of Object.keys(prices)) if (model.includes(key) && (!best || key.length > best.length)) best = key;
  return best ? prices[best] : null;
}

function* sessionFiles(dir) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* sessionFiles(p);
    else if (e.name.endsWith('.jsonl')) yield p;
  }
}

function emptyBucket() {
  return { requests: 0, input: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, output: 0, subagentTokens: 0, mainTokens: 0, cost: { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 }, contexts: [], unpriced: {} };
}

function collect(args, prices) {
  const months = {};
  const seen = new Set();
  for (const file of sessionFiles(args.root)) {
    const isSubagentFile = file.split(path.sep).includes('subagents');
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      if (!line.includes('"usage"')) continue;
      let e;
      try { e = JSON.parse(line); } catch { continue; }
      const m = e.message;
      const u = m && m.usage;
      if (!u || !e.timestamp || e.type !== 'assistant') continue;
      const model = m.model || '?';
      if (model === '<synthetic>') continue;
      const month = e.timestamp.slice(0, 7);
      if ((args.since && month < args.since) || (args.until && month > args.until)) continue;
      if (m.id) {
        const key = m.id + '|' + (e.requestId || '');
        if (seen.has(key)) continue;
        seen.add(key);
      }
      const b = (months[month] = months[month] || emptyBucket());
      const cc = u.cache_creation || {};
      let w5 = cc.ephemeral_5m_input_tokens;
      let w1 = cc.ephemeral_1h_input_tokens;
      if (w5 == null && w1 == null) { w5 = u.cache_creation_input_tokens || 0; w1 = 0; }
      const t = { input: u.input_tokens || 0, w5: w5 || 0, w1: w1 || 0, read: u.cache_read_input_tokens || 0, output: u.output_tokens || 0 };
      const total = t.input + t.w5 + t.w1 + t.read + t.output;
      b.requests++;
      b.input += t.input; b.cacheWrite5m += t.w5; b.cacheWrite1h += t.w1; b.cacheRead += t.read; b.output += t.output;
      const sub = isSubagentFile || e.isSidechain === true;
      if (sub) b.subagentTokens += total; else { b.mainTokens += total; b.contexts.push(t.input + t.w5 + t.w1 + t.read); }
      const p = priceFor(model, prices);
      if (!p) { b.unpriced[model] = (b.unpriced[model] || 0) + total; continue; }
      const fast = u.speed === 'fast' ? (p.fastMultiplier || 1) : 1;
      b.cost.input += t.input * p.input * fast;
      b.cost.cacheWrite += (t.w5 * p.input * p.cacheWrite5m + t.w1 * p.input * p.cacheWrite1h) * fast;
      b.cost.cacheRead += t.read * p.input * p.cacheRead * fast;
      b.cost.output += t.output * p.output * fast;
    }
  }
  return months;
}

function pct(x, total) { return total ? Math.round((1000 * x) / total) / 10 : 0; }

function summarise(months) {
  const out = {};
  for (const month of Object.keys(months).sort()) {
    const b = months[month];
    const cw = b.cacheWrite5m + b.cacheWrite1h;
    const tokens = b.input + cw + b.cacheRead + b.output;
    const c = b.cost;
    const cost = c.input + c.cacheWrite + c.cacheRead + c.output;
    const ctx = b.contexts.slice().sort((x, y) => x - y);
    out[month] = {
      requests: b.requests,
      tokens: { input: b.input, cacheWrite: cw, cacheRead: b.cacheRead, output: b.output, total: tokens },
      tokenShare: { input: pct(b.input, tokens), cacheWrite: pct(cw, tokens), cacheRead: pct(b.cacheRead, tokens), output: pct(b.output, tokens) },
      costShare: cost ? { input: pct(c.input, cost), cacheWrite: pct(c.cacheWrite, cost), cacheRead: pct(c.cacheRead, cost), output: pct(c.output, cost), context: pct(c.cacheWrite + c.cacheRead, cost) } : null,
      subagentTokenShare: pct(b.subagentTokens, b.subagentTokens + b.mainTokens),
      contextPerTurn: ctx.length ? { average: Math.round(ctx.reduce((s, x) => s + x, 0) / ctx.length), p90: ctx[Math.min(ctx.length - 1, Math.floor(0.9 * ctx.length))] } : null,
      unpricedTokens: b.unpriced,
    };
  }
  return out;
}

function render(summary) {
  const k = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'k' : String(n));
  const lines = [];
  for (const [month, s] of Object.entries(summary)) {
    lines.push(`${month}  ${s.requests} requests, ${k(s.tokens.total)} tokens`);
    lines.push(`  share of tokens: cache reads ${s.tokenShare.cacheRead}%, cache writes ${s.tokenShare.cacheWrite}%, output ${s.tokenShare.output}%, uncached input ${s.tokenShare.input}%`);
    if (s.costShare) lines.push(`  share of cost:   cache reads ${s.costShare.cacheRead}%, cache writes ${s.costShare.cacheWrite}%, output ${s.costShare.output}%, uncached input ${s.costShare.input}%  (context = reads + writes = ${s.costShare.context}%)`);
    if (s.contextPerTurn) lines.push(`  context per main-session turn: average ${k(s.contextPerTurn.average)}, p90 ${k(s.contextPerTurn.p90)}`);
    lines.push(`  subagents: ${s.subagentTokenShare}% of tokens`);
    const un = Object.keys(s.unpricedTokens);
    if (un.length) lines.push(`  unpriced models (in token shares, not in cost shares): ${un.join(', ')}`);
  }
  return lines.join('\n') || 'No usage records found.';
}

if (require.main === module) {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) { process.stdout.write(fs.readFileSync(__filename, 'utf8').split('\n').slice(3, 9).map((l) => l.replace(/^\/\/ ?/, '')).join('\n') + '\n'); process.exit(0); }
  const summary = summarise(collect(args, loadPrices(args.prices)));
  process.stdout.write((args.json ? JSON.stringify(summary, null, 2) : render(summary)) + '\n');
}

module.exports = { parseArgs, priceFor, collect, summarise, render, loadPrices };

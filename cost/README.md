# usage-report: where your agent's tokens and cost go

[`USAGE.md`](../USAGE.md) argues that context size drives cost. This script lets you check that claim on
your own data instead of taking it from me. It reads the session files Claude Code keeps on your disk
(`~/.claude/projects/**/*.jsonl`) and prints, per month:

- the four kinds of tokens (uncached input, cache writes, cache reads, output), as a share of tokens and a share of cost;
- how much of the cost is context (cache reads plus cache writes);
- context size per main-session turn, average and 90th percentile;
- the share of tokens spent by subagents.

```bash
node cost/usage-report.js                          # every month on this machine
node cost/usage-report.js --since 2026-11 --until 2026-11
node cost/usage-report.js --json                   # machine-readable
node cost/usage-report.js --prices my-prices.json  # your own price table
```

Nothing leaves your machine. The output is shares and token counts, no prompts or file contents.

## Two traps it handles

1. **Duplicate records.** A session file repeats the same usage record for several content blocks of one
   response. Counting lines overcounts. On one real session of mine, 166 usage lines were 65 responses, which
   would have overstated cache reads by 2.5x. The report counts each response once, keyed by message id
   plus request id.
2. **Token share is not cost share.** Cache reads are almost all the tokens but cost a fraction of fresh
   input, and the fraction differs by model (0.1x by default, 0.05x on Opus 5.5 and Sonnet 5.5). Cost
   shares are weighted per model from [`prices.json`](prices.json). A model missing from the table is
   counted in tokens and listed as unpriced, never priced by guess.

It prints shares, not dollars: list prices aren't what a subscription bills, and the shares are what tell
you where to act.

## How it's checked

- [`test/usage-report.test.js`](test/usage-report.test.js) builds session files with known contents,
  including the traps above, and asserts every number against values worked out by hand in the test's
  comments.
- Against real data, it reproduced the numbers in `USAGE.md` (63,309 requests in November; cache reads
  98.0% of tokens and 52.8% of cost; context 83.1% of cost). It matched a separate script I'd written
  earlier exactly, on request count and token totals. Both scripts share the de-duplication rule, so that
  rule was checked on its own (the 166-lines-for-65-responses count above).

## Limits

- `prices.json` is a snapshot of Anthropic's November 2026 list prices. Prices change; keep your own copy.
  Haiku 5.5's higher rate for prompts over 100k tokens isn't modelled.
- It reads Claude Code's local file format, which isn't a published contract and could change.
- It's for your own machine. Your organisation's real bill lives in the provider's usage and cost reports.

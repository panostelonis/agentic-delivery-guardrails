#!/usr/bin/env node
'use strict';

// PreToolUse hook on shell commands — guardrails 1 (no auto-merge) and 6 (no environment changes).
//  - merge: refuses PR merge/complete commands and pushes (incl. force pushes) to protected branches.
//  - prod:  refuses commands whose text matches a configured production pattern (off until configured).
// Human override: GUARDRAILS_ALLOW_MERGE=1 / GUARDRAILS_ALLOW_PROD=1 in the session's environment.
//
// Known limit, kept on purpose: this matches command text, so it cannot tell using a production hostname
// from mentioning it (a sed pattern, an echo, a grep). It fails closed: a mention is blocked too.

const { load, readStdin, block } = require('./config');

const MERGE_CMDS = [
  /\bgh\s+pr\s+merge\b/i,
  /\bglab\s+mr\s+merge\b/i,
  /\baz\s+repos\s+pr\s+update\b.*--status\s+completed\b/i,
];

function pushesToProtected(cmd, branches) {
  for (const m of cmd.matchAll(/\bgit\s+push\b([^;&|]*)/gi)) {
    const args = m[1].trim().split(/\s+/).filter(Boolean);
    const refs = args.filter((a) => !a.startsWith('-')).slice(1); // drop the remote
    for (const r of refs) {
      const dest = r.includes(':') ? r.split(':').pop() : r;
      const name = dest.replace(/^\+/, '').replace(/^refs\/heads\//, '');
      if (branches.includes(name)) return name;
    }
  }
  return null;
}

readStdin((input) => {
  const tool = input.tool_name || '';
  if (tool !== 'Bash' && tool !== 'PowerShell') process.exit(0);
  const cmd = String((input.tool_input || {}).command || '');
  const cfg = load(input);

  if (process.env.GUARDRAILS_ALLOW_MERGE !== '1') {
    if (MERGE_CMDS.some((re) => re.test(cmd))) {
      block('merging is a human decision (guardrail 1). Leave the PR open and report that it is ready for review.');
    }
    const branch = pushesToProtected(cmd, cfg.protectedBranches);
    if (branch) {
      block(`pushing to protected branch "${branch}" (guardrail 1). Push a feature branch and open a PR.`);
    }
  }

  if (process.env.GUARDRAILS_ALLOW_PROD !== '1' && cfg.prodPatterns.length) {
    const hit = cfg.prodPatterns.find((p) => new RegExp(p, 'i').test(cmd));
    if (hit) {
      block(`this command matches production pattern /${hit}/ (guardrail 6). Production actions are taken ` +
        'by a human. If you only mention the name (a grep, an echo, a sed pattern), rephrase without it.');
    }
  }
  process.exit(0);
});

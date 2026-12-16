#!/usr/bin/env node
'use strict';

// PreToolUse hook — guardrails 4 (schema stays in human hands) and 6 (no environment or config changes).
// Refuses agent writes to protected paths: exact for the file tools (Write, Edit, MultiEdit, NotebookEdit),
// best effort for shell commands (a write operator plus a protected path in the same command).
// Human override: start the session with GUARDRAILS_ALLOW_PROTECTED=1 in the environment. The agent cannot
// set that for the hook process; an inline prefix in its own command does not reach it.

const { load, matchProtected, readStdin, block } = require('./config');

const FILE_TOOLS = { Write: 'file_path', Edit: 'file_path', MultiEdit: 'file_path', NotebookEdit: 'notebook_path' };
const SHELL_WRITE = /(^|[^<>])>>?|\btee\b|\bsed\s+(-[a-zA-Z]*i|--in-place)|\b(cp|mv|rm|truncate|install)\b|Set-Content|Add-Content|Out-File|Remove-Item|Move-Item|Copy-Item/;

readStdin((input) => {
  if (process.env.GUARDRAILS_ALLOW_PROTECTED === '1') process.exit(0);
  const cfg = load(input);
  const tool = input.tool_name || '';
  const ti = input.tool_input || {};

  if (FILE_TOOLS[tool]) {
    const file = ti[FILE_TOOLS[tool]];
    const hit = file && matchProtected(file, input, cfg);
    if (hit) {
      block(`${file} matches protected path "${hit}". Schema, CI and environment files are changed by a ` +
        'human (guardrails 4 and 6). Write the proposed change into your summary or a separate note instead.');
    }
    process.exit(0);
  }

  if (tool === 'Bash' || tool === 'PowerShell') {
    const cmd = String(ti.command || '');
    if (!SHELL_WRITE.test(cmd)) process.exit(0);
    for (const token of cmd.split(/[\s"'`;|&()<>]+/).filter(Boolean)) {
      const hit = matchProtected(token, input, cfg);
      if (hit) {
        block(`this command writes and names ${token}, which matches protected path "${hit}" ` +
          '(guardrails 4 and 6). Propose the change for a human to apply.');
      }
    }
  }
  process.exit(0);
});

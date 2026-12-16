#!/usr/bin/env node
'use strict';

// UserPromptSubmit hook — cost discipline. Every turn re-reads the whole conversation, so cost per turn
// grows with context size, not with the size of the question. Warns when the main conversation passes
// contextWarnAt tokens (default 200k), then once per further contextStep (default 100k), and asks the
// agent to say whether the next step needs this history or can restart from files.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { load, readStdin } = require('./config');

function lastContextTokens(transcript) {
  const size = fs.statSync(transcript).size;
  const len = Math.min(size, 4 * 1024 * 1024);
  const buf = Buffer.alloc(len);
  const fd = fs.openSync(transcript, 'r');
  fs.readSync(fd, buf, 0, len, size - len);
  fs.closeSync(fd);
  const lines = buf.toString('utf8').split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes('"usage"')) continue;
    let e;
    try { e = JSON.parse(lines[i]); } catch { continue; }
    if (e.isSidechain || e.type !== 'assistant') continue;
    const u = e.message && e.message.usage;
    if (!u || (e.message.model || '') === '<synthetic>') continue;
    return (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
  }
  return 0;
}

readStdin((input) => {
  try {
    const tp = input.transcript_path;
    if (!tp || !fs.existsSync(tp)) return;
    const cfg = load(input);
    const ctx = lastContextTokens(tp);
    if (ctx < cfg.contextWarnAt) return;
    const level = cfg.contextWarnAt + Math.floor((ctx - cfg.contextWarnAt) / cfg.contextStep) * cfg.contextStep;
    const state = path.join(process.env.GUARDRAILS_STATE_DIR || os.tmpdir(), `guardrails-ctx-${input.session_id || 'x'}`);
    let last = 0;
    try { last = parseInt(fs.readFileSync(state, 'utf8'), 10) || 0; } catch { /* first warning */ }
    if (level <= last) return;
    fs.writeFileSync(state, String(level));
    const k = Math.round(ctx / 1000);
    process.stdout.write(JSON.stringify({
      systemMessage: `Context ${k}k tokens (over ${level / 1000}k). Every turn re-reads all of it.`,
      hookSpecificOutput: {
        hookEventName: 'UserPromptSubmit',
        additionalContext: `Context guard: this conversation is at ${k}k tokens. At the start of your reply, in one ` +
          'line, say whether the next step needs this accumulated context. If not (new topic, a finished step, a ' +
          'review that can restart from files), recommend writing a short hand-off note and starting a fresh ' +
          'session, and name the files the new session should read. If it does, say so in one line and continue.',
      },
    }));
  } catch { /* a guard must never break the session */ }
});

'use strict';

// Shared config for the guardrail hooks. Defaults below; a repo overrides them with
// .claude/guardrails.json (see guardrails.example.json). Arrays replace, they do not merge,
// so a repo that lists its own protectedPaths owns the whole list.

const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  // Guardrails 4 and 6: paths an agent may read but never write.
  protectedPaths: [
    '**/migrations/**',
    '**/migration/**',
    '**/db/migrate/**',
    '.github/workflows/**',
    '.gitlab-ci.yml',
    'azure-pipelines*.yml',
    '**/.env',
    '**/.env.*',
    '**/*.tf',
  ],
  // Guardrail 1: branches nobody but a human merges or pushes into.
  protectedBranches: ['main', 'master', 'develop'],
  // Guardrail 6: text that identifies production (hostnames, CLI targets, log indexes). Empty = off.
  prodPatterns: [],
  // Cost: warn when the main conversation passes this many context tokens, then every step after.
  contextWarnAt: 200000,
  contextStep: 100000,
};

function projectDir(input) {
  return process.env.CLAUDE_PROJECT_DIR || (input && input.cwd) || process.cwd();
}

function load(input) {
  const file = path.join(projectDir(input), '.claude', 'guardrails.json');
  let repo = {};
  try { repo = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* no repo config: defaults */ }
  return { ...DEFAULTS, ...repo };
}

// Minimal glob: ** = any depth, * = within one segment, ? = one char. Matched against a
// forward-slash path relative to the project dir.
function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      const slash = glob[i + 2] === '/';
      re += slash ? '(?:.*/)?' : '.*';
      i += slash ? 2 : 1;
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp('^' + re + '$', 'i');
}

function relPath(file, input) {
  const abs = path.resolve(projectDir(input), file);
  return path.relative(projectDir(input), abs).split(path.sep).join('/');
}

function matchProtected(file, input, cfg) {
  const rel = relPath(file, input);
  return cfg.protectedPaths.find((g) => globToRegExp(g).test(rel)) || null;
}

function readStdin(cb) {
  let raw = '';
  process.stdin.on('data', (c) => (raw += c)).on('end', () => {
    let input;
    try { input = JSON.parse(raw); } catch { process.exit(0); }
    cb(input);
  });
}

function block(msg) {
  process.stderr.write('Blocked by guardrail: ' + msg);
  process.exit(2);
}

module.exports = { DEFAULTS, load, globToRegExp, relPath, matchProtected, readStdin, block };

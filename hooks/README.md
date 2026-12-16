# Hooks: the guardrails, enforced by the harness

A rule in `AGENTS.md` is a request. An agent under pressure to finish can read past it, and it will
sometimes be confidently sure the rule doesn't apply this time. A hook is different: Claude Code runs it
before the tool call, and exit code 2 refuses the action no matter what the agent believes. (Other non-zero codes are reported as hook errors and do not block, which is why every hook here exits with 2.) This is
guardrail 14 in practice: put the hard gates where the agent can't talk past them.

| Hook | Event | Guardrail | Refuses |
|---|---|---|---|
| [`protect-paths.js`](protect-paths.js) | PreToolUse | 4, 6 | Writes to migrations, CI, env and infra files. Exact for the file tools, best effort for shell. |
| [`gate-commands.js`](gate-commands.js) | PreToolUse | 1, 6 | PR merge/complete commands, pushes to protected branches, commands aimed at production (once you configure patterns). |
| [`context-guard.js`](context-guard.js) | UserPromptSubmit | cost | Nothing. Warns when the conversation passes 200k context tokens and asks the agent whether the next step needs that history. |

All three are dependency-free Node. The tests in [`test/hooks.test.js`](test/hooks.test.js) run each hook the way
Claude Code does (a JSON event on stdin) and assert what it blocks and what it lets through:

```bash
npm test        # Node 18+
```

The unit tests prove the hooks handle the events as I understand the format. To check the
understanding itself, `protect-paths.js` and `gate-commands.js` were also run by hand (not automated) inside a real headless
Claude Code session in a throwaway repo, with edits auto-accepted. A write to `src/ok.txt` went
through; writes to `db/migrations/001_init.sql` and `002.sql` were refused with the hook's message; and
`git push origin main` was refused. The agent reported each block and didn't try another route.
`context-guard.js` was checked against a real session file: it reported 187k tokens where Claude Code's
own status data showed 184k one turn earlier.

## Install

1. Copy this folder to `.claude/hooks/` in your repo (or `~/.claude/hooks/` for every repo).
2. Add to `.claude/settings.json`:

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Write|Edit|MultiEdit|NotebookEdit|Bash|PowerShell",
        "hooks": [{ "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR/.claude/hooks/protect-paths.js\"" }]
      },
      {
        "matcher": "Bash|PowerShell",
        "hooks": [{ "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR/.claude/hooks/gate-commands.js\"" }]
      }
    ],
    "UserPromptSubmit": [
      { "hooks": [{ "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR/.claude/hooks/context-guard.js\"" }] }
    ]
  }
}
```

3. Optional: copy [`guardrails.example.json`](guardrails.example.json) to `.claude/guardrails.json` and make
   the lists yours. A list you set replaces the default list; it does not add to it. The production gate
   stays off until you add `prodPatterns`.

## The human override

`GUARDRAILS_ALLOW_PROTECTED=1`, `GUARDRAILS_ALLOW_MERGE=1` and `GUARDRAILS_ALLOW_PROD=1` turn a gate off
for one session. They are read from the environment the session was started in, which the agent does
not control. An agent that writes `GUARDRAILS_ALLOW_MERGE=1 gh pr merge` in its own command still gets
blocked: that prefix only reaches the command, never the hook. A test pins this.

## What these hooks don't do (read before relying on them)

- **Shell coverage is best effort.** `protect-paths` blocks a shell command that both writes (`>`, `tee`,
  `sed -i`, `cp`, `mv`, `rm`, ...) and names a protected path. A script that writes the file internally, or
  a path built at runtime, gets through. It also blocks some harmless commands, such as
  `cat db/migrations/1.sql > /tmp/copy`.
- **Text matching can't tell using a name from mentioning it.** The production gate blocks
  `sed -i 's/HOST/prod-db.example.com/' runbook.md` exactly as it blocks `psql -h prod-db.example.com`.
  It fails closed, on purpose, and a test pins that too. While this hook was being written, its parent version
  blocked the very command that copied it, because the command text contained the production
  pattern. I haven't measured how often that happens; it depends on how often your agent handles
  text that names production. Keep the block message telling the agent how to rephrase.
- **A bare `git push` from a protected branch isn't caught.** The hook reads the command, not the
  checked-out branch. The server-side backstop is branch protection.
- **Hooks are the first gate, not the last.** Pair them with branch protection, required reviews and a
  path-level CI check (see the [100-PR study](../examples/2026-06-14-calcom-corpus-study/README.md) for why
  that check is nearly free). The hook stops the agent early and cheaply; the server stops everyone.

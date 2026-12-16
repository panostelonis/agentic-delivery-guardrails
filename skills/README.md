# Skills

Claude Code commands that check your changes against the guardrails, not just describe them.

Install: copy a file into `~/.claude/commands/` (global) or `.claude/commands/` (per-repo), then
invoke it as `/<name>` in Claude Code.

| Skill | What it does |
|---|---|
| [`guardrail-check.md`](guardrail-check.md) | Reviews the current diff against the repo's hard gates and flags any crossing before you open a PR |
| [`review-changes.md`](review-changes.md) | A grounded review of a PR or branch: pinned to the head SHA, spec pass over the ticket and its siblings before code findings, a proof step and a `[Certain\|Likely\|Guessing]` tag per finding, a verify gate, and a split across subagents for large changes |

These are deliberately generic. The value is the *shape* — a review that knows your hard gates and
refuses to wave through a schema change or a config edit. Fork and tune to your repo.

# Using an AI coding agent without burning money: directives

The guardrails bound what an agent may change and claim. This page is about the third thing you lose
control of: **cost**. It is a set of directives, each with its reason, written for Claude Code but
mostly portable. At the end there's a block you can paste into your `CLAUDE.md`.

## The one fact everything follows from

**Every turn re-reads the whole conversation.** The model doesn't remember; the harness sends the
full context again on each turn, mostly from the prompt cache. So cost per turn grows with context
size, not with the size of your question. A question asked at 400k tokens of context costs several
times what the same question costs at 100k.

In one month of my own heavy daily use, about 98% of tokens were cache reads, the model re-reading
context rather than writing output. That's one person's number, not a reproducible measurement.
Check your own with `/cost`, `/status` or your account's usage page before taking my word for it. If
your split looks anything like that, **context size is the lever, not the model price.**

## Directives

### 1. One topic per session
Name each session after its work (`claude -n <topic>`). When the topic changes, end the session and
start a fresh one instead of carrying on. A session that drifted through four topics re-reads all
four on every turn.

### 2. Hand off through files, not through history
Before you close a session, have the agent write a short hand-off note (≤25 lines): what to read first,
what's done (PRs, branches), the ordered next steps, and any rules you set along the way. Also save
anything that exists only in the chat: drafts, decisions, mappings. Start the next session by pointing
it at the note. You keep continuity and drop the history. This beats `/compact`, which keeps a lossy
summary of everything; the note keeps exactly what the next step needs.

### 3. Act at a context threshold
Pick a number (200k works) and when you pass it, ask: does the next step need this history? Usually
it doesn't: a step finished, or a review can restart from files. Then hand off and restart.
[`hooks/context-guard.js`](hooks/context-guard.js) does the asking for you, once per 100k past the
threshold.

### 4. Keep big reads out of the main context
Logs, long diffs, many files, pipeline YAML, ticket dumps: give them to a subagent and ask for the
conclusion with `file:line` pointers. The dump stays in the subagent's context and you pay for it
once, instead of on every later turn of your main session. Aggregate before reading: a script that
counts and groups log lines beats pasting the raw log. Trim JSON to the fields you need before you
print it.

### 5. Route work by what can be checked, not by how hard it feels
- **Reasoning work** (design, review findings, verification, code that goes into a PR, text other
  people read): the strongest model. For subagents, don't set a model, so they inherit the session's.
- **Mechanical work** (extraction, grep or log fan-out, counts, formatting, file inventories): the
  smallest model (`model: haiku` for a Claude Code subagent). It costs a fraction per token.
- **The quality gate makes the cheap model safe:** ask for checkable output (ids, counts, `file:line`),
  then spot-check two items or re-run one deterministic check yourself. If a check fails, redo the task
  on the strong model and stop using the cheap one for that kind of task. Never route findings,
  verdicts or design calls to the cheap model; you can't check those mechanically.

### 6. Don't fork a large context
A forked subagent copies the parent's entire context into each of its own turns. Forking from a 400k
session makes every fork turn cost what a 400k turn costs. Above roughly 150k, spawn a fresh agent with
a written brief instead. Writing the brief also forces you to know what you're asking.

### 7. Spawn agents for breadth, not for small tasks
An agent costs a brief on the way in and a summary on the way out, and both lose detail. For a handful
of tool calls, do it in the main session. Delegate when the work is independent and parallel, or when
it means reading across many files and you only need the conclusion.

### 8. Fail fast instead of looping
Cap retries at two attempts per failure, then stop and report (guardrail 3). A third, fourth or fifth
attempt re-reads a growing context each time and usually means the task is underspecified, not that
the next patch will work.

### 9. Ask for evidence once, not "are you sure?" five times
Make the agent tag each load-bearing claim `[Certain]`, `[Likely]` or `[Guessing]` and attach the
command it ran (guardrail 11). Rework is the most expensive token spend there is, and most of it starts
with a confident claim nobody checked.

### 10. Put durable rules in `CLAUDE.md`, not in every prompt
If you've corrected the agent twice on the same thing, it belongs in `CLAUDE.md` (or a skill, for
long procedures). A rule written once costs a few cached tokens per turn. The same rule retyped and
re-litigated costs a correction cycle every time it's forgotten.

### 11. Name the tests
`-Dtest=A,B` or `--changed` instead of the full suite. Select tests by the callers of the methods you
changed. A full suite run inside an agent session costs minutes of wall clock, plus the tokens spent
reading its output.

### 12. Keep the machine usable when you run several sessions
Once you run three or four sessions in parallel, the laptop becomes the bottleneck. Run long jobs in
the background so the session stays interactive, put a CPU budget on test and build jobs so parallel
sessions queue instead of thrashing, and give each session its own git worktree.

## What doesn't help much
- **Switching to a cheaper main model to save money.** The savings are small next to context size, and
  you pay them back in rework.
- **Shorter prompts.** Your prompt is a rounding error next to the context it's appended to.
- **`/compact` as a habit.** Useful when you truly need the thread, but a hand-off note is cheaper
  and more accurate.

## Paste into your `CLAUDE.md`

```markdown
## Sessions and cost
- One topic per session. On a topic change, say so in one line and suggest a hand-off note plus a fresh session.
- Before a session ends: save anything that exists only in the chat to files, and write a hand-off note
  (≤25 lines: read first, state, next steps, rules for this topic).
- Context over 200k: say in one line whether the next step needs this history; if not, recommend a
  hand-off and name the files the fresh session should read.
- Big reads (logs, long diffs, many files) go to a subagent that returns the conclusion with file:line.
  Aggregate and trim before printing anything large.
- Subagents: no model override for reasoning work. Use the smallest model for mechanical work, then
  spot-check two items or re-run one deterministic check. Never the smallest model for findings,
  verdicts, design decisions, PR code or text other people read.
- No forks above ~150k context; spawn a fresh agent with a written brief.
- Don't spawn an agent for a handful of tool calls.
- Two failed attempts at the same failure: stop and report what each attempt revealed.
- Tag load-bearing claims [Certain|Likely|Guessing] with the command that proves them. Never report done
  without the evidence.
- Name the tests to run (callers of changed methods) instead of the full suite. Long runs in the background.
```

## Measure it
Before and after you adopt these, compare two numbers over a week: total spend (or tokens), and
average context size per turn. If the second drops and the work still gets done, the directives are
doing their job. If you measure it on a public task, open an issue with the numbers; a reproducible
before-and-after is exactly what the [roadmap's](ROADMAP.md) cost item is missing.

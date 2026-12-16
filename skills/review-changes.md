---
description: Grounded review of a PR or branch — pinned to the head SHA, spec pass before code findings, one proof step and a confidence tag per finding, a verify gate, and a split across subagents for large changes
---

# Review changes

Review the change named in `$ARGUMENTS` (a PR id, or `<branch> [<base>]`). Add `again` to review only what
changed since your last pass. This review exists because the usual failure is not a missed bug. It is a
finding reported from the diff alone, a guess that reads like a fact, or a spec check that stopped at the
ticket's own acceptance criteria.

## 1. Pin what you review
- Take the source, target and **head SHA** from the git host and review at that SHA:
  `git diff origin/<target>...<head>`. Never the local checkout; it is usually on another branch.
- Put the head SHA in the output. `again` diffs from it.

## 2. Spec pass, before any code finding
Read in this order, and say when a later source overrides an earlier one:
1. The linked ticket: description, acceptance criteria, and **every comment**. Decisions often live in
   comments and never make it into the criteria.
2. The parent and **all sibling tickets**. A "missing" item may be delivered by a sibling.
3. Related tickets and in-flight PRs on the same ticket in other repos.
4. The requirements section, when a criterion is ambiguous.

Then build a criteria ↔ implementation matrix (done / partial / missing / deferred / out of scope) and a
contradiction check across comments, criteria, PR description, code and tests. Flag tests that lock in a
contested behaviour. Treat PR-description claims ("verified", "nothing else reads X") as claims to check
(guardrail 10).

## 3. Large changes: split across subagents
Trigger: more than 10 non-test source files, more than 600 non-test lines, or more than one PR.
- One spec agent (§2), one agent per slice of 3–8 related files, one tests/definition-of-done agent.
- Each area agent gets the SHAs, its files, the relevant criteria and §4, and returns findings in §5 shape.
- You merge, de-duplicate, then run the verify gate yourself. Never forward a subagent's finding unchecked
  (guardrail 13).

## 4. Grounding, for every finding
- **One proof step outside the diff** where the claim depends on it: route exists → the router; column →
  the schema; field → both sides of the contract; "nothing else uses X" → grep callers at the head SHA;
  criterion → quote it.
- **Tag it** `[Certain]` (proven), `[Likely]` (one step unproven) or `[Guessing]` (no evidence). A guess is
  written as a question and never sets severity.
- **Severity comes from the criterion or contract**, not from how it feels.
- **If one grep or query would answer it, run it** instead of asking the author.
- **Verify gate:** before you output, re-prove every BLOCK and WARNING, or have an independent subagent try
  to refute it. Drop or downgrade what doesn't survive.

## 5. Finding shape
`**[BLOCK|WARNING|SUGGESTION] <title>** [Certain|Likely|Guessing]` · What · Where (`file:line` at the head
SHA) · Why (criterion, rule or contract) · Proof (what you checked) · Fix.

## 6. Also report
- **Definition of done:** build green at the head SHA, approvals given before the latest commits,
  coverage that was actually measured, tests per changed logic file, the repo's commit and size rules.
- **Simplification**, report-only on someone else's PR: duplication or an existing helper to reuse, each
  with a `file:line` pointer.
- **Not checked:** every source or proof step you skipped. Silence means it was checked.
- **Suggested PR comments:** short, plain, one per finding. Post nothing unless asked.

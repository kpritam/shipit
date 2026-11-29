---
name: shipit-followup
description: Address the review comments on a pull request - read every thread, decide what each one asks for, apply the code changes, push, and reply. Use when the user types /shipit-followup with a PR number.
argument-hint: <pr-number | pr-url> [--gate "<command>"] [--since <iso-date>]
disable-model-invocation: true
allowed-tools: Bash(git:*), Bash(gh:*), Bash(date:*), Bash(mkdir:*), Read, Glob, Workflow
---

# /shipit-followup

Address the review on `$ARGUMENTS` via the `watch-pr-comments` workflow.

This skill pushes commits and posts public comments on a PR. It is `disable-model-invocation: true`
on purpose — it runs only when a human types `/shipit-followup`.

## Pre-resolved run context

- run id: !`date +%Y%m%d-%H%M%S`
- repo root: !`git rev-parse --show-toplevel 2>/dev/null || pwd`
- dirty files: !`git status --porcelain 2>/dev/null | wc -l | tr -d ' '`
- shipit root: !`echo "${SHIPIT_ROOT:-$HOME/.shipit}"`
- pipeline script: !`ls .claude/workflows/watch-pr-comments.js "$HOME/.claude/workflows/watch-pr-comments.js" 2>/dev/null | head -1 || echo '(not installed)'`

## Steps

1. **Refuse to start on a dirty tree.** If `dirty files` above is not `0`, stop. The workflow runs
   `gh pr checkout`, which would either fail or carry the user's uncommitted work onto the PR branch.
   Tell them to commit or stash; never stash for them.

2. **Resolve the PR number.** A bare number is used as is. A url is reduced to its trailing number.
   If `$ARGUMENTS` is empty, use `gh pr status --json number` for the current branch's PR, and stop if
   there is none — do not guess a number.

3. **Resolve the gate command** exactly as `/shipit` does: `--gate` if given, otherwise the first of
   `justfile` (`just check`), `Makefile` (`make check`), `package.json` (`npm run check`),
   `build.gradle*`/`pom.xml` (`./gradlew check` / `./mvnw verify`), `Cargo.toml` (`cargo test`),
   `go.mod` (`go test ./...`). Never invent one.

4. **Invoke the workflow.** Call `Workflow` with `name: "watch-pr-comments"` and `args` below. If the
   name does not resolve, retry once with `scriptPath` set to the **pipeline script** path above. Never
   fall back to an inline `script`.

   ```json
   {
     "prNumber": 0,
     "repoPath": "<repo root from above>",
     "runId": "<run id from above>",
     "runDir": "<shipit root>/runs/pr-<number>-<run id>",
     "gateCommand": "<resolved in step 3>",
     "since": "<--since value, or omit>"
   }
   ```

   Pass `prNumber` as a number, not a string.

5. **Report the outcome.**

   | status | what to tell the user |
   |---|---|
   | `addressed` | what changed, what was rejected and on what evidence, and how many replies posted |
   | `nothing_to_do` | how many comments were seen and that all threads were already resolved |
   | `blocked` | the reason verbatim — a dirty tree, or a gate the changes broke. Nothing was pushed |
   | `invalid_args` | a bug in this skill — name the missing keys |

   The workflow reports `replies_intended` and `publish.replies_posted` separately. If they differ,
   say so and list `publish.failures`: some reviewers were left without an answer, and a silent
   mismatch reads as a thread that was addressed when it was not.

## What this deliberately does not do

- It never force-pushes, amends, or rebases. Line comments on a PR are anchored to its commits.
- It does not resolve threads. A human decides whether a reply settles their objection.
- It does not re-run the review panel. These comments came from humans who already read the code.

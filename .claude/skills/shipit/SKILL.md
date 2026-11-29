---
name: shipit
description: Run one task end to end through the Shipit pipeline - locate, plan, implement, deslop, review panel, judge, fix, verify, open PR. Use when the user types /shipit with a task description or ticket key.
argument-hint: <task description or ticket key> [--plan <path>] [--spec <path>] [--gate "<command>"] [--resume <run-id>] [--from <stage>] [--stop-after <stage>] [--only <stage>] [--strong-model <alias>]
disable-model-invocation: true
allowed-tools: Bash(git:*), Bash(date:*), Bash(mkdir:*), Bash(just:*), Read, Glob, Skill, Workflow
---

# /shipit

Run `$ARGUMENTS` end to end through the `task-pipeline` workflow.

This skill opens a pull request. It is `disable-model-invocation: true` on purpose — it runs only
when a human types `/shipit`.

## Pre-resolved run context

- run id: !`date +%Y%m%d-%H%M%S`
- started at: !`date -u +%Y-%m-%dT%H:%M:%SZ`
- repo root: !`git rev-parse --show-toplevel 2>/dev/null || pwd`
- current branch: !`git rev-parse --abbrev-ref HEAD 2>/dev/null || echo '(not a git repo)'`
- head sha: !`git rev-parse --short HEAD 2>/dev/null || echo none`
- dirty files: !`git status --porcelain 2>/dev/null | wc -l | tr -d ' '`
- shipit root: !`echo "${SHIPIT_ROOT:-$HOME/.shipit}"`
- install: !`[ -n "${CLAUDE_PLUGIN_ROOT}" ] && echo plugin || echo copy`
- pipeline script: !`p=$(for f in "${CLAUDE_SKILL_DIR}/../../workflows/task-pipeline.js" .claude/workflows/task-pipeline.js "$HOME/.claude/workflows/task-pipeline.js"; do [ -f "$f" ] && { echo "$f"; break; }; done); echo "${p:-(not installed)}"`
- build files: !`ls justfile Makefile package.json build.gradle build.gradle.kts pom.xml Cargo.toml go.mod pyproject.toml 2>/dev/null | paste -sd' ' - || echo none`
- review skills available: !`ls -d .claude/skills/code-review-* $HOME/.claude/skills/code-review-* $HOME/.claude/plugins/*/skills/code-review-* 2>/dev/null | sed 's|.*/||' | sort -u | paste -sd', ' - || echo none`

## Steps

1. **Refuse to start on a dirty tree - unless resuming.** If `--resume` was given, skip this check
   entirely: a dirty tree is expected (it's whatever the resumed run's last mutating stage left
   behind), and the pipeline's own tree-fingerprint check is the real gate on it. Otherwise, if
   `dirty files` above is not `0`, stop and tell the user to commit or stash first. The pipeline
   diffs against head to build its patches; uncommitted work would be attributed to the run and
   could be reverted by a fix cycle.

2. **Resolve the gate command.** Use `--gate` if given. Otherwise read the repo's own task runner —
   see **build files** above — and take the first that exists: `justfile` (`just check`), `Makefile`
   (`make check`), `package.json` scripts (`npm run check`), `build.gradle*`/`pom.xml`
   (`./gradlew check` / `./mvnw verify`), `Cargo.toml` (`cargo test`), `go.mod` (`go test ./...`).
   Open the file and confirm the target exists before you commit to it. Never invent a command — if
   none resolves, ask.

   **Resolve the standards review skill** in the same pass. The review panel's standards lens needs a
   skill that encodes *this stack's* conventions. Pick from **review skills available** above the one
   matching the language the gate builds, and pass its name as `standardsSkill`. If none matches, omit
   the key — the lens then reviews against the conventions it can read out of the repo itself, which is
   correct but weaker. Never pass a skill for a different language: conventions from the wrong stack are
   worse than none.

3. **Resolve the task.** If `$ARGUMENTS` looks like a ticket key (`[A-Z]+-\d+`), fetch it with the
   `jira-ticket` skill and pass the full description as `task`. Otherwise pass `$ARGUMENTS` verbatim.

4. **Resolve the plan and spec.** Pass `--spec <path>` as `specPath` and `--plan <path>` as `planPath`.
   If a plan was given but no spec, read the plan's header — `superpowers:writing-plans` plans carry a
   `**Spec:**` line — and pass that path as `specPath` too. The plan argues from the spec, so the two
   travel together and the pipeline judges against both.

   If neither is given but `$ARGUMENTS` names a plan file that exists, treat it as `--plan`. Do not go
   hunting for a plan otherwise: silently adopting a stale plan file is worse than writing a fresh one.

5. **Resolve resume and stage-selection flags, if given.**

   - `--resume <run-id>`: reuse that run's own directory (`<shipit root>/runs/<run-id>`) as `runDir`
     instead of minting a fresh one, and pass `resume: true`. The directory must already exist —
     if it does not, stop and say so rather than silently starting a fresh run under that name.
   - `--from <stage>` / `--stop-after <stage>`: pass through as `fromStage` / `stopAfter`, one of
     `setup, locate, plan, implement, deslop, review, judge, fix, verify, pr`. `--from` requires
     `--resume` — the pipeline validates this itself and returns `invalid_args` if you omit it, but
     catching it here saves a round trip.
   - `--only <stage>`: shorthand for `--from <stage> --stop-after <stage>` — pass both.
   - `--strong-model <alias>`: the model for the plan, the judge's adjudication, and the final
     escalated attempt of a bounded loop. Pass it through as `strongModel`. Omit it to keep `opus`.
     `fable` is the documented alias for Claude Code's most capable model; it costs more and is not
     served by every provider, so use it only when the user asks.

   Without `--resume`, mint the run id and directory exactly as before (**run id**/**shipit root**
   above). `--from`/`--stop-after`/`--only` all work the same with or without `--resume` — `--stop-
   after` alone (no `--resume`) just runs a fresh checkpoint-and-stop, useful on its own to see the
   plan before committing to the rest of the run.

6. **Invoke the workflow.** The **install** line above says how ShipIt is installed. As a plugin,
   every name is scoped by the plugin: call `Workflow` with `name: "shipit:task-pipeline"` and pass
   `agentNamespace: "shipit:"`, because the agents are `shipit:shipit-gate` and so on. As a copy
   under `.claude/`, call it with `name: "task-pipeline"` and omit `agentNamespace`. If the name does
   not resolve, retry once with `scriptPath` set to the **pipeline script** path above and the same
   `args`. Never fall back to an inline `script` — an inline copy is a fork of the pipeline that no
   test covers.

   ```json
   {
     "task": "<the resolved task text>",
     "planPath": "<--plan path, or omit>",
     "specPath": "<--spec path, or omit>",
     "runId": "<run id from above, or the --resume run-id>",
     "runDir": "<shipit root>/runs/<run id>",
     "repoPath": "<repo root from above>",
     "baseSha": "<head sha from above>",
     "baseBranch": "<current branch from above>",
     "gateCommand": "<resolved in step 2>",
     "standardsSkill": "<resolved in step 2, or omit>",
     "resume": "<true if --resume was given, else omit>",
     "fromStage": "<resolved in step 5, or omit>",
     "stopAfter": "<resolved in step 5, or omit>",
     "strongModel": "<resolved in step 5, or omit>",
     "agentNamespace": "<shipit: when installed as a plugin, else omit>",
     "startedAt": "<started at from above>"
   }
   ```

   `Workflow` returns as soon as the run is accepted, with `status: "async_launched"`. Check its
   `error` field first: a script that fails its syntax check comes back launched with `error` set and
   never runs. Otherwise tell the user the run started, its `runDir`, and that `/workflows` shows its
   progress, then wait for the task-completion notification that carries the pipeline's own result.
   If the run is paused or stopped in this session, relaunch it with `resumeFromRunId` set to the
   `runId` that `Workflow` returned: completed agents return their saved results. `--resume <run-id>`
   is the other kind of resume — it reads ShipIt's own artifacts and works across sessions.

   With `planPath`, the Plan stage transcribes and conflict-scans that plan on sonnet instead of
   designing on opus. Without it, the pipeline writes its own plan — do not run
   `superpowers:writing-plans` yourself first to fill the gap; the pipeline's planner has the locator
   findings and emits the schema the rest of the run reads.

7. **Report the outcome.** The completion notification carries the pipeline's `status`. Relay it
   plainly and point at `<runDir>` for the full trace:

   | status | what to tell the user |
   |---|---|
   | `pr_opened` | the PR url, the judge's score, and what verify proved |
   | `needs_review` | the PR opened, but a verify-fix landed a change nothing re-reviewed — name the specific finding |
   | `stopped_early` | the checkpoint requested by `--stop-after`/`--only`; point at the stage's own artifact so they can inspect it, and mention `--resume <run-id> --from <next-stage>` to continue |
   | `needs_input` | the plan's open questions, verbatim — these block implementation |
   | `blocked` | which gate failed and the attempt count, plus the failing log path |
   | `pr_failed` | the change is done, gated, judged, and verified — only opening the PR failed (auth, network); say so and point at the branch, if one was pushed |
   | `budget_exhausted` | the run stopped before a phase it couldn't afford under the token target; mention `--resume` to continue with a fresh budget |
   | `crashed` | an unexpected error, not a defect the pipeline itself caught — check whether work was landed as a draft (`wip` in the manifest) before treating it as fully lost |
   | `baseline_red` | the repo did not build *before* the run; the pipeline changed nothing |
   | `invalid_args` | a bug in this skill, or a bad `--from`/`--stop-after` value — name the missing/invalid keys and do not retry blindly |

   For any status that stops without a PR but has a real, gated change, check `wip` in the run's
   manifest — the pipeline tries to land such work as a draft PR rather than discard it; if `wip.
   landed` is true, tell the user where it went instead of only reporting the stop.

   Never restate a stage's output as your own conclusion. If a stage returned `null` (a dead
   subagent), say so rather than treating it as a pass.

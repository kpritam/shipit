<p align="center">
  <img src=".github/assets/banner.svg" alt="ShipIt: a software factory for Claude Code" width="720">
</p>

<p align="center">
  <strong>Give Claude Code one task. Get back one reviewed, verified pull request.</strong>
</p>

<p align="center">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-3fd99a?style=flat-square"></a>
  <img alt="Built for Claude Code" src="https://img.shields.io/badge/built%20for-Claude%20Code-b690f0?style=flat-square">
  <img alt="Node 20 or newer" src="https://img.shields.io/badge/node-%E2%89%A520-2fc7d4?style=flat-square">
</p>

ShipIt runs a single task through a fixed multi-agent pipeline inside Claude Code. You type `/shipit <task>`. Specialised agents locate the code, plan the change, implement it, strip the slop, review it from several angles, judge the findings, fix what matters, verify the result, and open a pull request.

Every stage writes a JSON artifact to disk. A read-only dashboard turns those artifacts into a browsable trace of every run.

<p align="center">
  <img src=".github/assets/screenshots/run-console.png" alt="ShipIt run console: the pipeline graph of one run, with judge scores per cycle on the left, the stage timeline on the right and the judge, fix and re-review ledger below" width="900">
</p>

<p align="center"><sub>One run in the dashboard: a judge sent two must-fix items back, the fixer rejected one with evidence, and the re-review passed. More in <a href="#dashboard">Dashboard</a>.</sub></p>

## Why

A single long agent session drifts. It forgets the plan, grades its own work, and says "done" without proof. ShipIt splits the job so that no stage checks its own output:

- The planner writes checkable acceptance criteria. Later stages judge against them.
- Reviewers report everything. Only the judge filters.
- The gate command (your build and tests) runs after each change, so a red build stops the run.
- Verify drives the real app and captures evidence instead of trusting the diff.
- Each stage leaves an artifact. You can resume a run, or inspect why it stopped.

## Pipeline

```mermaid
flowchart LR
    A(["/shipit task"]) --> S[Setup<br/>baseline gate, size]
    S --> L[Locate<br/>parallel read-only sweeps]
    L --> P[Plan<br/>acceptance criteria]
    P --> I[Implement<br/>gate after each task]
    I --> D[Deslop<br/>code, then tests]
    D --> R[Review panel<br/>one agent per lens]
    R --> J{Judge<br/>filters findings}
    J -- must fix --> F[Fix<br/>bounded cycles]
    F --> R
    J -- clean --> V[Verify<br/>run the real app]
    V --> PR[Open PR]
    PR --> AR[(Archive)]
```

| Stage | What it does |
|---|---|
| Setup | Creates the run directory, runs the baseline gate, decides the run size. |
| Locate | Several cheap read-only agents search the repo by axis (symbols, surface, tests). |
| Plan | Writes acceptance criteria and tasks. Or transcribes a plan you pass with `--plan`. |
| Implement | Bounded attempts per task. The gate runs after each one. |
| Deslop | Deletion-only passes over the code, then over the tests. |
| Review | One agent per lens: standards, criteria, correctness, and security when the diff touches it. |
| Judge | The only filtering stage. Decides what must be fixed and what is deferred. |
| Fix | Bounded cycles. Re-reviews only the lenses the judge names. |
| Verify | Drives the real app and captures evidence. |
| PR | Opens the pull request. |
| Archive | Writes the manifest for the dashboard. |

An interactive version of this diagram is in [`diagrams/shipit.pipeline.workflow.html`](diagrams/shipit.pipeline.workflow.html).

## Quick start

### Prerequisites

- [Claude Code](https://claude.com/claude-code) with [dynamic workflows](https://code.claude.com/docs/en/workflows) (the `Workflow` tool). They are on for paid plans; on Pro, turn on the Dynamic workflows row in `/config`. Use v2.1.271 or later: older versions ignore the `omitClaudeMd` agent field, so two agents carry more context than they need.
- `git`, and the [GitHub CLI](https://cli.github.com/) (`gh`) signed in, so the pipeline can open and update pull requests.
- A repo with a build or test command ShipIt can use as its gate.
- Node 20 or newer, only for the dashboard and the tests.

### Install

Pick one of the two ways. Do not use both, or you get two `/shipit` commands.

**As a plugin (recommended).** This repo is its own plugin marketplace. In Claude Code:

```text
/plugin marketplace add kpritam/shipit
/plugin install shipit@shipit
```

On Claude Code v2.1.275 or later, `/plugin install shipit --marketplace kpritam/shipit` does both in one step. Updates arrive through `/plugin`. The plugin's commands are `/shipit:shipit` and `/shipit:shipit-followup`; the bare `/shipit` and `/shipit-followup` also work unless another command has the same name. Claude Code scopes the plugin's agents and workflows by its name (`shipit:shipit-gate`, `shipit:task-pipeline`), and the skills detect this and pass the prefix to the workflow.

**As plain files.** ShipIt is also plain files under `.claude/`. Copy them into the project you want to work on, or into your user directory to use them everywhere.

```bash
git clone https://github.com/kpritam/shipit.git
cd shipit

# Into one project
TARGET=/path/to/your/project/.claude

# Or for every project
# TARGET=~/.claude

mkdir -p "$TARGET"
cp -R .claude/agents .claude/skills .claude/workflows "$TARGET"/
```

Copy the whole `agents/` directory: the workflows name every agent in it, including `shipit-recorder`, which writes the run artifacts. The skill uses the workflow that sits next to it first, then the project's `.claude/`, then `~/.claude/`.

### Run

Commit or stash your work first. ShipIt refuses to start on a dirty tree, because it builds its patches against `HEAD`.

```text
/shipit add rate limiting to the login endpoint
/shipit PROJ-123
/shipit "add rate limiting" --plan docs/plans/rate-limit.md --gate "npm run check"
```

Flags:

| Flag | Meaning |
|---|---|
| `--plan <path>` | Use an existing plan instead of writing one. |
| `--spec <path>` | The spec the plan argues from. Read from the plan header if omitted. |
| `--gate "<command>"` | The build and test command. Overrides auto-detection. |
| `--resume <run-id>` | Continue an earlier run in its own run directory. |
| `--from <stage>` | With `--resume`, restart from this stage. |
| `--stop-after <stage>` | Stop after a stage so you can inspect its artifact. |
| `--only <stage>` | Shorthand for `--from <stage> --stop-after <stage>`. |
| `--strong-model <alias>` | Model for the plan, the judge's adjudication and the final escalated attempt. Default `opus`. See Configuration. |

Stages are `setup`, `locate`, `plan`, `implement`, `deslop`, `review`, `judge`, `fix`, `verify`, `pr`.

The run ends with a status: `pr_opened`, `needs_review`, `stopped_early`, `needs_input`, `blocked`, `pr_failed`, `budget_exhausted`, `crashed`, `baseline_red` or `invalid_args`. [`SKILL.md`](.claude/skills/shipit/SKILL.md) explains each one.

### Follow up on review comments

```text
/shipit-followup 42
```

This reads every review thread on the pull request, applies the requested changes in one serialised pass, runs the gate, pushes, and replies. It takes `--gate`, `--since <iso-date>` and `--strong-model`. `watch-pr-comments.js` is the workflow behind it.

A run starts in the background. `/workflows` shows its phases and each agent's token use, and the result arrives when it finishes. If you pause or stop a run, ask Claude to relaunch it in the same session: the runtime returns the agents that already finished from its saved results. `--resume <run-id>` is ShipIt's own resume. It reads the run directory, so it also works in a new session.

Both skills open or update public pull requests. They are marked `disable-model-invocation`, so only you can start them.

## Configuration

| Setting | How it works |
|---|---|
| `SHIPIT_ROOT` | Where run artifacts go. Defaults to `~/.shipit`. Runs live in `$SHIPIT_ROOT/runs/<run-id>`. The dashboard reads the same variable. |
| Gate command | `--gate` wins. Otherwise the skill reads the first task runner it finds: `justfile` (`just check`), `Makefile` (`make check`), `package.json` (`npm run check`), Gradle or Maven, `Cargo.toml`, `go.mod`. It confirms the target exists and never invents one. If nothing resolves, it asks. |
| Standards review skill | Optional. If a `code-review-*` skill for your language is installed (in `.claude/skills`, `~/.claude/skills` or a plugin), the standards lens loads it. Without one, that lens reviews against conventions it reads from the repo. |
| `jira-ticket` skill | Optional. If the task looks like a ticket key such as `PROJ-123`, ShipIt fetches it with a skill named `jira-ticket`. You supply that skill. Without it, pass the task as text. |
| Strong model | `--strong-model` sets the model for the three adjudicating steps: writing the plan, the judge's first pass and any judge pass after the fixer pushed back, and the last attempt of a bounded loop. Default `opus`. [`fable`](https://code.claude.com/docs/en/model-config) is Claude Code's most capable alias; it costs more and is not on every provider. Every other stage keeps its own fixed tier. |
| Model pinning | Stages use the aliases `haiku`, `sonnet` and `opus`, which follow the latest model. To pin a version, set `ANTHROPIC_DEFAULT_OPUS_MODEL`, `ANTHROPIC_DEFAULT_SONNET_MODEL` or `ANTHROPIC_DEFAULT_HAIKU_MODEL`. An `availableModels` allowlist that blocks a stage's model makes that stage run on a substitute. |
| Prompt cache | Workflow agents keep their prompt cache for five minutes. A long run can set [`subagentPromptCacheTtl`](https://code.claude.com/docs/en/workflows#prompt-caching-in-a-fan-out) to `1h`; one-hour cache writes bill at a higher rate. |

### Run without a terminal

User-invoked skills work in [non-interactive mode](https://code.claude.com/docs/en/headless):

```bash
CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS=0 \
  claude -p '/shipit add rate limiting to the login endpoint' \
  --allowedTools 'Workflow' --output-format json
```

- `claude -p` waits for background workflows, but by default it stops waiting after 10 idle minutes. A ShipIt run takes longer, so `CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS=0` removes the cap.
- A `-p` run denies any tool call that would prompt. Allow `Workflow`, and allow what the agents run (your gate command, `git`, `gh`), with permission rules or `--permission-mode`.
- `--output-format json` reports `total_cost_usd` and a per-model breakdown that includes the workflow's agents.

## Observability

Every run writes plain JSON under `$SHIPIT_ROOT/runs/<run-id>/`. Nothing in it is computed by a model.

| File | What it holds |
|---|---|
| `manifest.json` | The rollup, written last. `status`, `counts` (findings, must-fix, fix cycles, criteria proven, and `gate_runs`, `gates_failed`, `implement_attempts`, `fix_attempts`, `verify_attempts`), `started_at`, `strong_model`, `budget_total`, `tokens_total`, and `stage_records`: one `{stage, type, model, effort, agent_type, task_id?, cycle?, ok?}` per stage. |
| `timeline.jsonl` | One line per completed stage: `stage`, `at`, and on newer runs `event: "completed"`, `artifact`, `type`, `model`, `effort`, and `ok` where the stage has a verdict (gate and verify `passed`, judge `pass`). |
| `nodes.jsonl` | A `started` line when each stage begins, then its identity and parent stages. Started-to-completed is that stage's wall time. |
| `NN-<stage>.json`, `gates/`, `diff/`, `verify/` | Each stage's full result, gate logs, patches and verify evidence. |

Retries are `implement_attempts - tasks_implemented`. Each new field is optional, so older runs still parse.

### Tokens and cost per stage

The workflow script cannot see what each agent spent, so ShipIt does not guess. Claude Code's [OpenTelemetry export](https://code.claude.com/docs/en/monitoring-usage) has the real numbers:

```bash
export CLAUDE_CODE_ENABLE_TELEMETRY=1
export OTEL_LOGS_EXPORTER=otlp
export OTEL_METRICS_EXPORTER=otlp
export OTEL_EXPORTER_OTLP_PROTOCOL=grpc
export OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4317
export OTEL_LOG_TOOL_DETAILS=1   # keep shipit-* agent and workflow names instead of "custom"
```

- Each `claude_code.api_request` event carries `cost_usd`, `input_tokens`, `output_tokens`, `cache_read_tokens`, `duration_ms` and `model`.
- Events from workflow agents also carry `workflow.run_id`, `workflow.name` (`task-pipeline`) and `agent.name` (the stage's agent, such as `shipit-judge`). Group by `workflow.run_id` and `agent.name` to get cost per stage for one run.
- Metrics such as `claude_code.cost.usage` carry `agent.name` but never the workflow run id. Use the events for per-run analysis.
- `OTEL_RESOURCE_ATTRIBUTES` adds your own tags, such as a team, to every metric and event.

## Run dashboard

A read-only Next.js app in `src/dashboard/`. It reads run artifacts from `SHIPIT_ROOT` and never writes to them.

```bash
cd src/dashboard
npm ci
npm run dev
```

Open the URL Next.js prints (usually http://localhost:3000). To use a different artifact location:

```bash
SHIPIT_ROOT=/path/to/artifacts npm run dev
```

It shows per-run stage traces, review lenses and judge verdicts, plus trends across runs, and it understands every run status both workflows write. A missing artifact shows as "not recorded" rather than an empty or zero value. See [`PRODUCT.md`](PRODUCT.md) and [`DESIGN.md`](DESIGN.md) for the intent and the design system.

To try it without running the pipeline, point it at the demo data: 12 fictional runs across three made-up repos. See [`examples/README.md`](examples/README.md).

```bash
cd src/dashboard
SHIPIT_ROOT="$(pwd)/../../examples/demo-runs" npm run dev
```

## Dashboard

Every image below is the dashboard rendering the demo data in [`examples/`](examples/README.md).

<p align="center">
  <img src=".github/assets/screenshots/pipeline-graph.gif" alt="Animated pipeline graph: particles flow along the edges from setup through review, judge, fix, verify and the pull request" width="900">
</p>
<p align="center"><sub>The pipeline graph. Particles trace each stage into the stages it fed; parallel locate and review lenses share a row.</sub></p>

Click any image to open it at full resolution.

### Judge, fix, re-review

Each must-fix item sits next to what the fixer did, with the evidence. The verify column shows which acceptance criteria were proven.

<img src=".github/assets/screenshots/ledger-detail.png" alt="Ledger with two judge cycles: a must-fix item beside its fix and evidence, items left for a human, and verified acceptance criteria" width="900">

### Run registry

Every run, grouped by repo, with outcome, duration, tokens, judge cycles and final scores.

<img src=".github/assets/screenshots/runs-overview.png" alt="Run registry grouped by repo" width="900">

### Fix cycles

Three judge cycles and a verify catch, with each must-fix item traced to what the fixer did.

<img src=".github/assets/screenshots/run-console-fix-cycles.png" alt="Run console with three judge cycles and a verify catch" width="900">

### Stage inspector

A judge cycle's verdict and its must-fix items, with the lens that raised them.

<img src=".github/assets/screenshots/stage-inspector-judge.png" alt="Run console with judge cycle 0 focused in the stage inspector" width="900">

### Run in flight

Running stages are highlighted, stages not started yet show as dashed placeholders, and missing scores read "not recorded".

<img src=".github/assets/screenshots/run-console-in-flight.png" alt="Run console for a run still in progress" width="900">

### Repo page

One repo's runs, with a link to its trends.

<img src=".github/assets/screenshots/repo-page.png" alt="Repo page listing the runs of one repo" width="900">

<details>
<summary><strong>Trends</strong>: scores run against run, findings, review loop, evidence integrity, phase timing and token spend</summary>
<br>

<img src=".github/assets/screenshots/trends.png" alt="Trends page for one repo" width="900">

</details>

## Repo layout

```text
.claude-plugin/  plugin.json and marketplace.json (the plugin install)
.claude/
  agents/        shipit-* subagents (locator, planner, implementer, reviewer, judge, recorder, ...)
  skills/        /shipit and /shipit-followup
  workflows/     task-pipeline.js, watch-pr-comments.js
src/dashboard/   read-only Next.js run dashboard
examples/        demo run data for the dashboard, and its generator
tests/           pipeline flow tests (node:test)
diagrams/        interactive pipeline diagram
docs/            design spec for the dashboard
PATTERNS.md      multi-agent design patterns behind the pipeline
PRODUCT.md       dashboard purpose and users
DESIGN.md        dashboard design system
```

## Development

Pipeline tests need no dependencies and spend no tokens. They stub the agents and check the flow.

```bash
node --test tests/
claude plugin validate .
```

Dashboard checks:

```bash
cd src/dashboard
npm ci
npm test
npm run typecheck
npm run lint
npm run format:check
```

See [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request.

## Design notes

[`PATTERNS.md`](PATTERNS.md) is a checklist of multi-agent pipeline patterns: stage shapes, model allocation, context and state handoff, and how to avoid common failures. It is the reference to read before you change a stage or add one.

Short version of the rules the pipeline follows:

- Right-size the model to the stage. Haiku for mechanical work, Sonnet for generation, Opus (or `--strong-model`) for planning and judging.
- Use structured output at every stage boundary.
- Separate the agent that finds problems from the agent that decides which ones count.
- Persist state to artifacts, not to prompts.

## License

[MIT](LICENSE) (c) 2026 Pritam Kadam.

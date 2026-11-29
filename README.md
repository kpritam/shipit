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

- [Claude Code](https://claude.com/claude-code) with workflow support (the `Workflow` tool).
- `git`, and the [GitHub CLI](https://cli.github.com/) (`gh`) signed in, so the pipeline can open and update pull requests.
- A repo with a build or test command ShipIt can use as its gate.
- Node 20 or newer, only for the dashboard and the tests.

### Install

ShipIt is plain files under `.claude/`. Copy them into the project you want to work on, or into your user directory to use them everywhere.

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

The skill looks for the workflow in the project's `.claude/` first, then in `~/.claude/`.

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

Stages are `setup`, `locate`, `plan`, `implement`, `deslop`, `review`, `judge`, `fix`, `verify`, `pr`.

The run ends with a status: `pr_opened`, `needs_review`, `stopped_early`, `needs_input`, `blocked`, `pr_failed`, `budget_exhausted`, `crashed`, `baseline_red` or `invalid_args`. [`SKILL.md`](.claude/skills/shipit/SKILL.md) explains each one.

### Follow up on review comments

```text
/shipit-followup 42
```

This reads every review thread on the pull request, applies the requested changes in one serialised pass, runs the gate, pushes, and replies. It takes `--gate` and `--since <iso-date>`. `watch-pr-comments.js` is the workflow behind it.

Both skills open or update public pull requests. They are marked `disable-model-invocation`, so only you can start them.

## Configuration

| Setting | How it works |
|---|---|
| `SHIPIT_ROOT` | Where run artifacts go. Defaults to `~/.shipit`. Runs live in `$SHIPIT_ROOT/runs/<run-id>`. The dashboard reads the same variable. |
| Gate command | `--gate` wins. Otherwise the skill reads the first task runner it finds: `justfile` (`just check`), `Makefile` (`make check`), `package.json` (`npm run check`), Gradle or Maven, `Cargo.toml`, `go.mod`. It confirms the target exists and never invents one. If nothing resolves, it asks. |
| Standards review skill | Optional. If a `code-review-*` skill for your language is installed (in `.claude/skills`, `~/.claude/skills` or a plugin), the standards lens loads it. Without one, that lens reviews against conventions it reads from the repo. |
| `jira-ticket` skill | Optional. If the task looks like a ticket key such as `PROJ-123`, ShipIt fetches it with a skill named `jira-ticket`. You supply that skill. Without it, pass the task as text. |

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

It shows per-run stage traces, review lenses and judge verdicts, plus trends across runs. A missing artifact shows as "not recorded" rather than an empty or zero value. See [`PRODUCT.md`](PRODUCT.md) and [`DESIGN.md`](DESIGN.md) for the intent and the design system.

## Repo layout

```text
.claude/
  agents/        shipit-* subagents (locator, planner, implementer, reviewer, judge, ...)
  skills/        /shipit and /shipit-followup
  workflows/     task-pipeline.js, watch-pr-comments.js
src/dashboard/   read-only Next.js run dashboard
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

- Right-size the model to the stage. Haiku for mechanical work, Sonnet for generation, Opus for planning and judging.
- Use structured output at every stage boundary.
- Separate the agent that finds problems from the agent that decides which ones count.
- Persist state to artifacts, not to prompts.

## License

[MIT](LICENSE) (c) 2026 Pritam Kadam.

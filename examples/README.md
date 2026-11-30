# Demo runs

`demo-runs/runs/` holds 14 fictional ShipIt runs, so you can explore the dashboard without running the pipeline. The repos (`acme/payments-api`, `acme/web-console`, `acme/search-indexer`), people, code and pull requests are all made up.

## View the demo

The dashboard reads runs from `$SHIPIT_ROOT/runs`. Point `SHIPIT_ROOT` at `examples/demo-runs`:

```bash
cd src/dashboard
npm ci
SHIPIT_ROOT="$(pwd)/../../examples/demo-runs" npm run dev
```

Open the URL Next.js prints (usually http://localhost:3000).

## What is in it

| Run | Repo | Outcome | Shows |
|---|---|---|---|
| `20261104-091522` | payments-api | pr_opened | Security lens, 1 fix cycle, judge drops one finding and defers three |
| `20261106-160455` | web-console | pr_opened | An older run: no `nodes.jsonl`, `counts` or `tokens_total`, and one stage artifact missing |
| `20261108-084700` | search-indexer | pr_opened | Clean first pass |
| `20261112-143010` | payments-api | pr_opened | Clean pass, judge drops two `unknown` findings |
| `20261117-111840` | web-console | pr_opened | 2 fix cycles, a fix that needed the escalated attempt, and a verify catch with its delta re-review (cycle `verify-a1`) |
| `20261119-201512` | search-indexer | needs_input | Plan stopped on open questions |
| `20261121-102233` | payments-api | blocked | Gate stayed red after 3 implement attempts |
| `20261123-141205` | payments-api | budget_exhausted | Stopped before Verify at its token budget |
| `20261125-130944` | search-indexer | pr_opened | Fixer rejects a must-fix with evidence; the judge agrees |
| `20261126-093010` | payments-api | baseline_red | The repo's own gate was red before any change |
| `20261128-154210` | search-indexer | pr_failed | Trivial task (2 lenses, no locate); the PR could not be opened |
| `20261129-224512` | web-console | in progress | No manifest yet; two review lenses still running |
| `pr-93-20261129-101500` | web-console | addressed | A `/shipit-followup` run: `manifest.pr` is a bare number, one comment fixed, one rejected with evidence |
| `pr-219-20261129-134000` | payments-api | nothing_to_do | A `/shipit-followup` run where every thread was already resolved |

A run with no PR URL is matched to the `org/repo` its sibling PR runs recorded, so every run of a repo groups together. The in-flight run records no repo anywhere yet, so it sits in its own "Repo not recorded" group.

## Regenerate and check

Do not edit the JSON by hand. Change `generate-demo-runs.mjs` and rerun it. It is deterministic: the same script always writes the same bytes.

```bash
node examples/generate-demo-runs.mjs
```

The generator mirrors what `.claude/workflows/task-pipeline.js` writes: the file names, the `timeline.jsonl` and `nodes.jsonl` lines, the stage ids and parents, and the manifest rollup (`tally()`, `attemptCounts()` and `stageRecords()` are copied from the pipeline).

`demo-runs.test.ts` checks the data against the dashboard's own code. Every artifact must parse against `src/dashboard/lib/schema.ts` with no field degraded, and every run must load through `lib/runs.ts`. Run it from the dashboard so it resolves the dashboard's dependencies:

```bash
cd src/dashboard
npx vitest run --root ../.. --globals examples/
```

The README screenshots in `.github/assets/screenshots/` were taken from this data.

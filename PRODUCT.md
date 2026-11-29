# Product

## Register

product

## Users

Engineers who own or maintain the Shipit pipeline (`.claude/workflows/task-pipeline.js`) — the Claude
Code workflow that takes one task through setup, locate, plan, implement, deslop, review panel, judge,
fix, verify, PR, archive. They open this dashboard after a run, or several, to answer one question:
which stage is wasting money, missing bugs, or lying about what it did. They already speak the
pipeline's own vocabulary (lenses, judges, must_fix, verdicts, criteria) and read this at a desk, mid
investigation, not browsing casually on a phone.

## Product Purpose

Make Shipit pipeline runs legible without `jq`. Every stage of a run drops a JSON artifact that
currently nobody reads, because reading it means holding the shape in your head. This app turns those
artifacts into a persistent, browsable trace across every past run — not just the one a terminal
happens to be watching live — so someone can spot a lens that never gets kept, a judge quietly
dropping real findings, or a stage that silently stopped writing its artifact. Success looks like: the
next pipeline change becomes obvious from five minutes in this dashboard, instead of from re-reading
`task-pipeline.js` cold.

## Brand Personality

Instrument panel, not marketing page. Three words: **legible, unflinching, dense.** It never hides a
gap behind a friendly empty state — a missing artifact renders as "not recorded" in place, never
silence, never a crash. It never celebrates a number it can't back with a file on disk. Confidence
comes from precision — tabular figures, exact `file:line`, the raw log one click away — not from
decoration.

## Anti-references

Not a SaaS analytics dashboard (Vercel/Datadog-cute cards, gradient KPI tiles, hero-metric-plus-
sparkline blocks, rounded-card grids). Not a marketing site: no scroll storytelling, no confetti-for-
metrics, no illustrated empty states. Specifically already rejected in this codebase and not to be
reintroduced: a syntax-highlighted diff viewer, live SSE log tailing, a second database/ingestion
layer, and any new dependency beyond Next/Tailwind/Zod/Vitest/`recharts`/`@xyflow/react` without asking
first.

## Design Principles

1. Text is the design. Tables and tabular-numeral figures over chart-for-chart's-sake; reach for
   `recharts`/`@xyflow` only where a genuine time series or graph layout earns it.
2. A missing artifact is information, not an error. Render "not recorded" in place; never crash, never
   a silent zero.
3. Every number states its source. `manifest.counts` vs. a derived fallback, `timeline.jsonl` vs.
   unweighted `manifest.stages` — a disagreement between the two is itself a finding, never hidden.
4. Status color is reserved for pass / fail / attention; phase color marks position in the pipeline.
   Neither is ever used decoratively.
5. Read-only, always. Nothing here writes to a run directory, triggers a run, or fakes real-time
   updates it can't actually back.

## Accessibility & Inclusion

WCAG AA contrast on all text and status colors (the existing OKLCH token set is already tuned for
this — verify, don't relitigate). Reduced motion is a first-class state: both the `prefers-reduced-
motion` media query and the manual `data-motion="off"` toggle already implemented in `globals.css`
must keep working for any new motion added. Keyboard focus stays visible on every interactive element
(`:focus-visible` treatment). No audio.

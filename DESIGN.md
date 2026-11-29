---
name: Shipit Run Dashboard
description: An instrument panel for reading Claude Code Shipit pipeline runs off disk
colors:
  bg: "oklch(0.152 0.018 258)"
  bg-2: "oklch(0.196 0.020 258)"
  bg-3: "oklch(0.243 0.022 258)"
  bg-4: "oklch(0.292 0.024 258)"
  line: "oklch(0.318 0.022 258)"
  line-hi: "oklch(0.430 0.030 258)"
  ink: "oklch(0.952 0.010 258)"
  ink-2: "oklch(0.790 0.018 258)"
  ink-3: "oklch(0.662 0.020 258)"
  pass: "oklch(0.800 0.150 158)"
  fail: "oklch(0.678 0.205 25)"
  warn: "oklch(0.828 0.152 78)"
  judge: "oklch(0.745 0.150 300)"
  fix: "oklch(0.800 0.125 212)"
  gap: "oklch(0.700 0.045 258)"
  sample: "oklch(0.760 0.090 235)"
  blocker: "oklch(0.678 0.205 25)"
  major: "oklch(0.775 0.165 55)"
  minor: "oklch(0.845 0.130 105)"
  unknown: "oklch(0.720 0.075 300)"
  ph-kickoff: "oklch(0.740 0.095 252)"
  ph-implement: "oklch(0.805 0.125 200)"
  ph-cleanup: "oklch(0.815 0.105 138)"
  ph-review: "oklch(0.745 0.150 300)"
  ph-verify: "oklch(0.828 0.152 78)"
  ph-ship: "oklch(0.800 0.150 158)"
typography:
  mono:
    fontFamily: "ui-monospace, 'SF Mono', 'JetBrains Mono', Menlo, Consolas, monospace"
    fontSize: "12px"
    lineHeight: 1.45
  label:
    fontFamily: "{typography.mono.fontFamily}"
    fontSize: "9px"
    fontWeight: 600
    letterSpacing: "0.14em"
  prose:
    fontFamily: "system-ui, -apple-system, 'Segoe UI', 'Helvetica Neue', sans-serif"
    fontSize: "11px"
    lineHeight: 1.5
rounded:
  chip: "9px"
  none: "0px"
spacing:
  xs: "4px"
  sm: "7px"
  md: "11px"
  lg: "18px"
components:
  badge-pass:
    textColor: "{colors.pass}"
    backgroundColor: "oklch(0.800 0.150 158 / .11)"
    rounded: "{rounded.chip}"
  badge-fail:
    textColor: "{colors.fail}"
    backgroundColor: "oklch(0.678 0.205 25 / .13)"
    rounded: "{rounded.chip}"
  severity-chip:
    rounded: "{rounded.none}"
    typography: "{typography.label}"
---

# Design System: Shipit Run Dashboard

## 1. Overview

**Creative North Star: "The Control Room"**

Ported verbatim from an earlier control-room prototype (not included in this repo), this system reads like the
instrument panel of a machine you're operating, not a page you're browsing. Every hue on screen has a
job: phase hues track position in the pipeline (cool at kickoff, warming toward ship), status hues are
reserved exclusively for pass / fail / attention, and everything else is a tinted, desaturated neutral.
Density is deliberate — a 12px monospace body, 9px uppercase labels, tabular numerals everywhere a
figure could be compared to another — because the audience is an engineer mid-investigation, not a
visitor forming a first impression.

The system explicitly rejects the SaaS-analytics aesthetic: no gradient KPI tiles, no rounded hero-
metric cards, no illustrated empty states, no glassmorphism. A gap in the data (a missing artifact, an
un-recorded field) is rendered as a visible, textured "gap" pattern — a diagonal hatch, a dashed border
— never as blank space or a silently-zeroed number. The interface's only job is to make the next
pipeline change obvious; anything that doesn't serve that is cut.

**Key Characteristics:**
- Dark-only, OKLCH-tuned neutrals tinted toward a single cool blue hue (258°) at every lightness step
- Phase color (kickoff → implement → cleanup → review → verify → ship) never appears outside the
  pipeline graph, timeline, and stage badges
- Status color (pass / fail / warn) never appears outside a verdict, badge, or metric direction arrow
- A missing-data "gap" texture (dashed border + diagonal hash) as a first-class visual state, not an
  edge case
- Square-cornered severity chips vs. pill-shaped status badges vs. dashed gap tags: three distinct
  silhouettes so meaning never rides on color alone

## 2. Colors

A single hue family (258°, cool blue-gray) carries every neutral; six reserved hues carry all meaning.

### Primary
- **Fix Blue** (`oklch(0.800 0.125 212)`): links, the "fix" phase, primary interactive affordance.

### Tertiary
- **Judge Violet** (`oklch(0.745 0.150 300)`): the judge phase and judge-authored content exclusively.
- **Warn Amber** (`oklch(0.828 0.152 78)`): attention / hold states, the "now" breadcrumb, focus rings.

### Neutral
- **Void** (`oklch(0.152 0.018 258)`): page background.
- **Panel** (`oklch(0.196 0.020 258)`): header rail, panel chrome.
- **Panel Raised** (`oklch(0.243 0.022 258)`): nested panel surfaces.
- **Panel Highest** (`oklch(0.292 0.024 258)`): the most elevated flat surface (no shadows used).
- **Line** (`oklch(0.318 0.022 258)`) / **Line Hi** (`oklch(0.430 0.030 258)`): dividers, resting vs.
  emphasized borders.
- **Ink** (`oklch(0.952 0.010 258)`) / **Ink 2** (`oklch(0.790 0.018 258)`) / **Ink 3**
  (`oklch(0.662 0.020 258)`): primary text, secondary text, tertiary/label text, in descending emphasis.

### Named Rules
**The Reserved Hue Rule.** `pass`, `fail`, `warn`, `judge`, `fix`, `gap` are the only six non-neutral
hues in the system and each has exactly one meaning. A color is never chosen for a component because
it "looks good" there; if a use doesn't map to one of the six roles or a phase step, it uses a neutral.

**The Gap Texture Rule.** Missing or unavailable data is a diagonal-hatch, dashed-border pattern in
`gap` (`oklch(0.700 0.045 258)`), never a blank cell, an em-dash, or a silently-omitted row. Silence
reads as "nothing happened here," which is exactly the false signal this system exists to prevent.

## 3. Typography

**Body/Label Font:** `ui-monospace, "SF Mono", "JetBrains Mono", Menlo, Consolas, monospace`
**Prose Font:** `system-ui, -apple-system, "Segoe UI", "Helvetica Neue", sans-serif`

**Character:** Monospace-first, since ids, paths, and figures dominate the interface and must align in
a grid the eye can scan; sans-serif is reserved for anything a human actually wrote — rationale text,
task descriptions, findings prose — so authored language is visually distinct from structured data.

### Hierarchy
- **Body (mono, 400, 12px, 1.45)**: the default. Ids, run rows, table cells, chrome.
- **Prose (sans, 400, 11px, 1.5)**: rationale, task text, findings `what`/`fix`, anything quoting a
  human or an agent's free-text output. Line-clamped to 2–3 lines by default with an explicit expand.
- **Label (mono, 600, 9px, uppercase, 0.1–0.2em tracking)**: field names, badges, section headers. The
  smallest, most compressed text in the system — deliberately quiet next to the data it labels.
- **Numeral (mono, 600, 11–19px, tabular-nums)**: any figure meant to be compared against another
  (scores, counts, durations). Always `font-variant-numeric: tabular-nums`.

### Named Rules
**The Authored-Text Rule.** The moment text stops being structured data and starts being something a
person or agent wrote in sentences, it switches font family from mono to sans. This is the only signal
distinguishing "the system observed this" from "someone said this."

## 4. Elevation

Flat by default. There are no drop shadows on cards, panels, or buttons anywhere in the system — depth
comes from background-lightness steps (`bg` → `bg-2` → `bg-3` → `bg-4`) and 1px borders, never from
blur or shadow. The one exception is deliberately narrow: floating, transient overlays (the pipeline-
graph hover tooltip) get a single soft ambient shadow because they visually detach from the flat plane
beneath them.

### Shadow Vocabulary
- **Ambient float** (`box-shadow: 0 8px 22px oklch(0.10 0.02 258 / .6)`): the *only* shadow in the
  system. Reserved for the graph tooltip and any future transient, cursor-anchored overlay. Never
  applied to a resting panel, card, or button.

### Named Rules
**The Flat-Plane Rule.** Elevation is communicated by background lightness and border weight, not
shadow. If a new component reaches for `box-shadow` to look "raised," that's a signal to use a lighter
background step instead — shadow is reserved for things that float above the plane, not things that
sit on it.

## 5. Components

### Badges (status pill)
- **Shape:** pill (`border-radius: 9px`), 1px border, tinted fill at ~11% opacity of the status hue.
- **Variants:** `pass` / `fail` / `warn` / `info` (neutral) / `smpl` (sample/estimated data).
- **Character:** the rounded silhouette is reserved for run/verdict *status* specifically — never reused
  for severity or data-gap meaning, so shape alone disambiguates category before color is even read.

### Severity chips
- **Shape:** square corners (`border-radius: 0`), 1px border, tinted fill.
- **Variants:** `blocker` (fail red) / `major` (orange) / `minor` (yellow) / `unknown` (violet).
- **Character:** deliberately not a pill — "severity chip" and "status badge" must never be visually
  confusable, since a `fail` status and a `blocker` finding mean different things.

### Gap tags
- **Style:** dashed border in `gap`, diagonal-hash background texture, uppercase label.
- **Character:** the system's signature component. Renders "this datum could not be recorded" as a
  loud, textured, unmissable state — the opposite of an AI-slop empty state that apologizes softly.

### Panels (`.pnl`)
- **Shape:** flat, square-cornered, `bg-2` surface, 1px `line` border on the header only.
- **Header:** 10px uppercase label, right-aligned optional readout (a bold numeral).
- **Character:** the system has no "card" component in the decorative sense — a panel is a labeled
  instrument, not a container for visual variety.

### Score meters (`.mtr`, `.matrix`)
- **Style:** a fixed-width label, a thin (5–8px) bar on a `bg` track with a `line` border, a
  tabular-numeral readout; direction arrows (▲/▼) in `pass`/`fail` mark score movement between cycles.
- **Character:** never a donut, gauge, or decorative chart — width is the only visual variable, so
  scores compare at a glance down a column.

### Ledger cards (`.cyc`)
- **Style:** flat card per fix/review cycle, header tinted by verdict (`fail`/`pass`/`catch`/`evid`),
  a `must_fix`↔`resolution` two-column pairing with a directional gutter arrow between them.
- **Character:** the pairing layout is load-bearing — it's the one place the finding-fate correlation
  (raised → kept/dropped → fixed/rejected) is made visible as a spatial relationship, not just a table.

### Navigation (header rail)
- **Style:** fixed 38px rail, cell-divided by 1px borders, a pulsing status beacon, breadcrumb trail
  with the current location in `warn`.
- **Character:** utilitarian, always visible, never collapses — this is a control room, the instrument
  rail doesn't hide itself to save space.

## 6. Do's and Don'ts

### Do:
- **Do** render a missing artifact as a `gap` tag or "not recorded" label in place — never a blank
  cell, an em-dash, or a silently-omitted row.
- **Do** keep phase color scoped to the pipeline graph, timeline, and stage badges; keep status color
  scoped to verdicts and score direction. Neither decorates unrelated UI.
- **Do** use `tabular-nums` on every figure that could sit in a column next to another figure.
- **Do** switch to the sans/prose font the instant text is authored language (rationale, task
  description, finding text) rather than structured data.
- **Do** flag a disagreement between a recorded number (`manifest.counts`) and a derived one, rather
  than silently preferring one.

### Don't:
- **Don't** introduce gradient KPI tiles, hero-metric-plus-sparkline blocks, or rounded SaaS-analytics
  cards — this is explicitly not that category of product, per PRODUCT.md's anti-references.
- **Don't** add a syntax-highlighted diff viewer, live SSE log tailing, or any ingestion/database layer
  — all three were considered and explicitly rejected for this app.
- **Don't** use glassmorphism, drop shadows on resting panels, or gradient text anywhere in this system.
- **Don't** reach for a new dependency outside Next/Tailwind/Zod/Vitest/`recharts`/`@xyflow/react`
  without asking first.
- **Don't** let a status pill and a severity chip share a silhouette; the shape distinction is
  intentional and load-bearing.

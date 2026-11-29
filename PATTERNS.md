# Multi-Agent Pipeline Patterns

A reference for reviewing or changing any locate → plan → implement → deslop → review → judge → fix →
verify → PR style pipeline. General and language-agnostic — drawn from Anthropic's own agent-building
research, adjacent industry practice (Aider, Cursor, LangGraph, AutoGen, CrewAI), and academic work on
agentic coding pipelines (SWE-agent-style systems, CodeMonkeys, Trae Agent).

Re-read this before restructuring a stage, adding a new one, or changing how stages hand off to each
other. It is a checklist of questions to ask, not a spec to copy literally.

## 1. Stage relationship shapes

Name which shape a transition actually is before optimizing it — parallelizing an evaluator-optimizer
loop, or forcing routing onto what's really a dynamic decomposition, produces brittle code because it
fights the shape.

- **Prompt chaining** — strictly sequential, each stage's output feeds the next verbatim. Right when
  order is a real dependency (plan → implement → verify).
- **Routing** — classify first, dispatch differently based on the classification (a size check before
  choosing how heavy the rest of the run should be; a model tier chosen by task nature).
- **Orchestrator-workers** — a lead agent decomposes *dynamically*; the worker set isn't fixed in
  advance. Different from routing, and different from a fixed decomposition into N predetermined
  sections (see sectioning below) — worth being precise about which one a stage actually is.
- **Evaluator-optimizer** — a generator's output is checked by a separate evaluator in a loop,
  sequential by nature. The honest name for a fix ↔ verify or fix ↔ re-review cycle. Don't force
  parallelism onto it.
- **Sectioning vs. voting** — the two ways to parallelize. Sectioning splits one task into independent,
  non-overlapping subtasks aggregated programmatically (e.g., N review lenses, each with a distinct,
  non-overlapping focus). Voting runs the *same* task N times and aggregates by threshold — a different,
  riskier tool (see §4).

Source: Anthropic, *Building Effective Agents* — https://www.anthropic.com/engineering/building-effective-agents

## 2. Compute/model allocation

- **Right-size by task nature, not by pipeline position.** Mechanical/deterministic stages (running a
  build, formatting a commit message, tallying a count) don't need a frontier model. Generative stages
  need a solid mid-tier model. Adjudicative stages that carry the most propagated risk justify the
  strongest model available.
- **Model cascading** — try a cheap model first, escalate to an expensive model only when the cheap
  attempt is judged insufficient, rather than fixing one tier for the whole stage regardless of outcome.
  Cleanest when escalation is triggered by an objective signal (a failing test, a red gate) rather than a
  subjective quality judgment — objective triggers remove ambiguity about *when* to escalate.
- **Fail-fast gating** — order the pipeline so a cheap, near-free, boolean-outcome check (compile, lint,
  a fast test subset) can short-circuit before expensive judgment stages run at all.
- **Make the strongest tier one knob, not a scattered literal.** In ShipIt the plan, the judge's
  adjudication and the last escalated attempt all read one `strongModel` value (`opus` by default, `fable`
  on request). Raising the ceiling for a hard task then changes exactly the adjudicative stages and
  nothing else.
- **Keep bookkeeping agents narrow.** An agent that only runs a prepared command (writing an artifact,
  dumping a directory) still pays for every tool schema and every project instruction it loads, on every
  turn. Give it its own definition with only the tools it needs and `omitClaudeMd: true` rather than a
  generic agent. ShipIt's `shipit-recorder` and `shipit-gate` do this.

Sources: Cursor Router (https://www.cursor.com/blog/how-cursor-router-works), Aider Architect/Editor
(https://aider.chat/2024/09/26/architect.html), FrugalGPT/LLM Cascade (https://arxiv.org/abs/2305.05176),
Claude Code model configuration (https://code.claude.com/docs/en/model-config) and subagent fields
(https://code.claude.com/docs/en/sub-agents).

## 3. Context & state management across turns

- **Context isolation with distilled returns** — a subagent should explore heavily but return only a
  condensed, structured result to whatever coordinates it. Isolate *exploration*; do **not** over-compress
  a decision-bearing handoff (plan → implement, judge → fix) into a one-line summary — that's how
  parallel agents end up making conflicting assumptions about shared state.
- **Structured, schema-constrained output at every stage boundary** — removes an entire class of "did
  stage N actually answer what stage N+1 needs" failures and makes every handoff mechanically checkable.
- **Context lifecycle management** — any stage that runs many turns (a long verify or fix loop) should be
  able to prune stale tool-result blocks as its window fills; durable state belongs in a persisted
  artifact a later stage reads, not restated in every prompt.
- **Prompt caching via a stable shared prefix** — when several calls share an identical prefix (e.g., a
  fan-out of N review lenses all carrying the same acceptance criteria and run context ahead of their
  lens-specific focus), ordering the identical part first and the call-specific part last is what makes
  that prefix cacheable. Confirm the underlying call wrapper actually applies cache-control breakpoints —
  the right ordering with no caching support behind it buys nothing.

Sources: Anthropic multi-agent research system (https://www.anthropic.com/engineering/multi-agent-research-system),
Cognition on multi-agent over-compression (https://cognition.com/blog/dont-build-multi-agents), Anthropic
context editing & memory tool (https://claude.com/blog/context-management), Anthropic prompt caching
(https://platform.claude.com/docs/en/build-with-claude/prompt-caching).

## 4. Review → judge → fix cycle design

- **Separate "generate findings" from "filter findings."** A reviewer instructed to report everything it
  can support, with no self-censoring, paired with one adjudicator that does all the filtering, beats
  asking each reviewer to also rank or suppress its own output — self-filtering costs recall, because a
  model told to "only report what matters" quietly drops borderline-but-real findings.
- **Bound every retry loop, and detect stalling, not just count attempts.** "Two consecutive rounds with
  identical failures" is a different signal from "still making progress" — treating them the same either
  gives up too early or spins forever.
- **Escalate to the strongest model on disagreement, sized to the disagreement** — not on the mere
  presence of any non-clean outcome. Reserve the most expensive judgment for cases where something
  actually contests a prior finding, not for a review with 4 clean fixes and 1 minor pushback.
- **Give "defer to a human" a real, distinct category** — separate from both "fix it" and "this is fine."
  Collapsing that distinction causes either silent scope creep (guessing) or silent risk-shipping
  (dropping something real because nothing forced a human-visible flag).
- **Be wary of naive multi-agent voting.** Running the same review N times and majority-voting sounds
  like free redundancy, but tends toward *false consensus* — agents converge on the same blind spot rather
  than catching each other's mistakes. If you want redundancy on a high-stakes lens, pair it with a
  dedicated adversarial critic pass, not more parallel voters of the same kind.

Sources: Anthropic multi-agent research system; adversarial review / structured disagreement
(https://arxiv.org/abs/2608.18167).

## 5. Verification economics

- **Evaluator-optimizer for fix ↔ verify** — verify should return a structured critique (what was
  expected, what was observed, why they differ), not a bare pass/fail, so the fixer has something to act
  on. Distinguish "refuted" (actionable, retry) from "unproven for an unrelated reason" (needs a human,
  not another blind attempt).
- **Speculative / best-of-N candidate generation with the verifier as selector** — generate several
  candidates in parallel and let a cheap, reasonably reliable check select among them, rather than
  iterating on one candidate serially. Coverage of a correct solution scales with parallel samples even
  when any single sample's success rate is modest — but this multiplies cost by N, so it's worth it only
  where verification is cheap and reliable enough to select well.
- **Streaming / incremental verification** — run the fastest available check (lint, type-check)
  immediately after each edit; reserve the full expensive suite as the final gate. Shortens each retry
  cycle without weakening what actually ships.

Sources: CodeMonkeys (https://arxiv.org/abs/2501.14723), Trae Agent (https://arxiv.org/abs/2507.23370),
"Large Language Monkeys" (https://arxiv.org/abs/2407.21787), Aider lint/test loop
(https://aider.chat/docs/usage/lint-test.html).

## 6. Parallelization mechanics

- **Fan-out/fan-in needs an explicit join barrier.** Confirm a parallel dispatch actually waits for every
  branch, not just the first to resolve — frameworks that formalize this (LangGraph `Send`, AutoGen
  `GraphFlow`, CrewAI `Flow`) all make the "wait for all" behavior an explicit, checkable setting.
- **Pipelining across stages (not just within one) is still mostly unsolved.** Anthropic's own reference
  multi-agent system is synchronous — it waits for a full fan-out before proceeding — and calls this out as
  a known limitation, not a solved problem. Don't treat the absence of stage-overlap as "behind
  industry practice"; it's closer to the current frontier.
- **Batch APIs suit latency-tolerant, independent, offline-ish workloads.** A flat-discount batch endpoint
  is a real cost win, but only where nothing downstream is synchronously blocked waiting on the result at
  interactive speed — check the actual latency budget before reaching for it.

Sources: Anthropic multi-agent research system; LangGraph Send
(https://docs.langchain.com/oss/python/langgraph/use-graph-api); Anthropic batch processing
(https://platform.claude.com/docs/en/build-with-claude/batch-processing).

## 7. Auditability as a design property

- **Compute anything countable in deterministic code — never ask a model to summarize or tally its own or
  another stage's output.** An LLM asked to summarize will summarize (approximate); that's the wrong tool
  for a number that has exactly one correct value.
- **Every stage should leave a durable, independently-inspectable artifact**, not just an in-memory value
  passed forward. This is what makes it possible to improve prompts from real run history instead of
  anecdote, and to tell "the pipeline made a bad call" apart from "the pipeline made a good call a human
  misunderstood."
- **Record each stage's identity and verdict where it is written, from values the orchestrator holds.**
  ShipIt's timeline line and manifest `stage_records` carry model, effort and the stage's own pass/fail,
  built in the script; only the timestamp comes from the shell, because a replayable script may not read
  the clock. Attempt and gate counts are tallied the same way.
- **Take spend from the runtime, not from an estimate.** Per-stage tokens and cost come from Claude Code's
  OpenTelemetry events (`workflow.run_id`, `agent.name`, `cost_usd`), not from a counter the script
  splits by guesswork while stages run in parallel.

Sources: Claude Code monitoring (https://code.claude.com/docs/en/monitoring-usage), dynamic workflows
(https://code.claude.com/docs/en/workflows).

## Checklist for reviewing a pipeline change

- [ ] What shape is this stage transition actually — chaining, routing, orchestrator-workers,
      evaluator-optimizer, sectioning, or voting? Does the code's structure match that shape?
- [ ] Does this stage's model tier match its task's *nature* (mechanical / generative / adjudicative),
      not just its position in the pipeline?
- [ ] Is there an objective (not just subjective) signal available to gate an escalation decision?
- [ ] Does a decision-bearing handoff carry the actual decision, not a lossy one-line summary of it?
- [ ] If two agents' outputs disagree, is there one place that adjudicates — and does escalation scale
      with how much is actually contested?
- [ ] Is "needs a human" a distinct, visible category, separate from both pass and fail?
- [ ] If this adds redundancy (running the same check twice), is it sectioned (different lenses) rather
      than naive voting (same lens, N times)?
- [ ] Does a bounded loop detect stalling (identical failure twice), not just count attempts?
- [ ] Is a fan-out's join actually a barrier (waits for all), and does it exploit prompt caching by
      putting the identical-across-branches content first?
- [ ] Is any number in this stage's output computed by an agent that could instead be computed
      deterministically from values already in hand?
- [ ] Does a new stage's agent exist in `.claude/agents/`, in `.claude-plugin/plugin.json`, and use only
      frontmatter fields a plugin agent honours (so the plugin and the copy install behave the same)?

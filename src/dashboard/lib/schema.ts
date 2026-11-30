import { z } from "zod";

/**
 * Every artifact shape the Shipit pipeline (.claude/workflows/task-pipeline.js)
 * writes, mirrored from its own inline JSON schemas. Every field is
 * `.optional().catch(undefined)`: a malformed or missing field degrades to
 * `undefined` in place rather than throwing, per docs/dashboard-prompt.md's
 * "be paranoid about the data" rule. z.unknown()/z.any() are never used bare -
 * Zod v4 throws on a missing key for those, unlike v3.
 */

const str = () => z.string().optional().catch(undefined);
const num = () => z.number().optional().catch(undefined);
const bool = () => z.boolean().optional().catch(undefined);
const strs = () => z.array(z.string()).optional().catch(undefined);
const cycleValue = () => z.union([z.number(), z.string()]).optional().catch(undefined);

export const SetupSchema = z
  .object({
    run_dir_ready: bool(),
    baseline_passed: bool(),
    baseline_failures: strs(),
    baseline_log: str(),
    size: z.enum(["trivial", "standard"]).optional().catch(undefined),
    size_reason: str(),
    repo_notes: str(),
    compile_scope_command: str(),
  })
  .optional()
  .catch(undefined);

export const LocateSchema = z
  .object({
    axis: str(),
    files: z
      .array(z.object({ path: str(), why: str() }).catch({}))
      .optional()
      .catch(undefined),
    entrypoints: strs(),
    tests: strs(),
    gaps: strs(),
  })
  .optional()
  .catch(undefined);

export const PlanTaskSchema = z
  .object({
    id: str(),
    title: str(),
    files: strs(),
    steps: strs(),
    verification: str(),
    consumes: strs(),
    produces: strs(),
  })
  .catch({});

export const PlanSchema = z
  .object({
    summary: str(),
    pr_summary: str(),
    commit_subject: str(),
    acceptance_criteria: strs(),
    must_not_change: strs(),
    tasks: z.array(PlanTaskSchema).optional().catch(undefined),
    seams: z
      .array(z.object({ seam: str(), sides: strs() }).catch({}))
      .optional()
      .catch(undefined),
    test_plan: strs(),
    decisions: z
      .array(z.object({ decision: str(), why: str() }).catch({}))
      .optional()
      .catch(undefined),
    open_questions: strs(),
    standards_skills: strs(),
    notes: str(),
  })
  .optional()
  .catch(undefined);

export const ImplementSchema = z
  .object({
    status: z.enum(["success", "partial", "blocked"]).optional().catch(undefined),
    changed_files: strs(),
    diff_summary: str(),
    commit_message: str(),
    interfaces_produced: strs(),
    deviations: strs(),
    criteria_unmet: strs(),
  })
  .optional()
  .catch(undefined);

export const GateFailureSchema = z
  .object({
    what: str(),
    file: str(),
    line: num(),
    message: str(),
    pre_existing: bool(),
  })
  .catch({});

export const GateSchema = z
  .object({
    passed: bool(),
    command: str(),
    failures: z.array(GateFailureSchema).optional().catch(undefined),
    total_failures: num(),
    log_path: str(),
  })
  .optional()
  .catch(undefined);

export const DeslopSchema = z
  .object({
    removed: z
      .array(z.object({ file: str(), what: str(), kind: str() }).catch({}))
      .optional()
      .catch(undefined),
    left_alone: z
      .array(z.object({ file: str(), why: str() }).catch({}))
      .optional()
      .catch(undefined),
    net_lines_delta: num(),
    changed_files: strs(),
    behavior_preserved: bool(),
  })
  .optional()
  .catch(undefined);

export const TestDeslopSchema = z
  .object({
    removed: z
      .array(
        z
          .object({
            file: str(),
            test: str(),
            why: str(),
            level: z.enum(["unit", "integration", "other"]).optional().catch(undefined),
          })
          .catch({}),
      )
      .optional()
      .catch(undefined),
    kept: z
      .array(z.object({ file: str(), why: str() }).catch({}))
      .optional()
      .catch(undefined),
    renamed: z
      .array(z.object({ from: str(), to: str(), why: str() }).catch({}))
      .optional()
      .catch(undefined),
    observations: strs(),
    tests_removed: num(),
    changed_files: strs(),
    gate_still_green: bool(),
  })
  .optional()
  .catch(undefined);

export const ReviewFindingSchema = z
  .object({
    file: str(),
    line: num(),
    severity: z.enum(["blocker", "major", "minor", "unknown"]).optional().catch(undefined),
    quote: str(),
    what: str(),
    fix: str(),
  })
  .catch({});

export const ReviewSchema = z
  .object({
    lens: str(),
    findings: z.array(ReviewFindingSchema).optional().catch(undefined),
    coverage_notes: str(),
  })
  .optional()
  .catch(undefined);

export const JudgeMustFixSchema = z
  .object({
    file: str(),
    change: str(),
    why: str(),
    raised_by: strs(),
  })
  .catch({});

export const JudgeSchema = z
  .object({
    pass: bool(),
    scores: z
      .object({
        criteria_met: num(),
        correctness: num(),
        fits_codebase: num(),
        simplicity: num(),
        test_value: num(),
      })
      .optional()
      .catch(undefined),
    must_fix: z.array(JudgeMustFixSchema).optional().catch(undefined),
    deferred: z
      .array(z.object({ what: str(), why: str() }).catch({}))
      .optional()
      .catch(undefined),
    dropped: z
      .array(z.object({ what: str(), why: str() }).catch({}))
      .optional()
      .catch(undefined),
    recheck_lenses: strs(),
    rationale: str(),
  })
  .optional()
  .catch(undefined);

export const FixResolutionSchema = z
  .object({
    item: str(),
    // watch-pr-comments.js keys a resolution by the triage item's `id`.
    id: str(),
    action: z.enum(["fixed", "rejected", "blocked"]).optional().catch(undefined),
    detail: str(),
    evidence: str(),
  })
  .catch({});

export const FixSchema = z
  .object({
    resolutions: z.array(FixResolutionSchema).optional().catch(undefined),
    out_of_scope_observations: strs(),
    changed_files: strs(),
  })
  .optional()
  .catch(undefined);

export const VerifyVerdictSchema = z
  .object({
    criterion: str(),
    verdict: z.enum(["proven", "refuted", "unproven"]).optional().catch(undefined),
    evidence_file: str(),
    observed: str(),
  })
  .catch({});

export const VerifySchema = z
  .object({
    passed: bool(),
    doctor_ok: bool(),
    verdicts: z.array(VerifyVerdictSchema).optional().catch(undefined),
    evidence_dir: str(),
    notes: str(),
  })
  .optional()
  .catch(undefined);

export const PrSchema = z
  .object({
    pr_url: str(),
    branch: str(),
    base: str(),
    title: str(),
    commit_sha: str(),
  })
  .optional()
  .catch(undefined);

/** `manifest.pr` is an object for a /shipit run (the `pr` stage's own result)
 * and a bare PR number for a /shipit-followup run (watch-pr-comments.js writes
 * `pr: prNumber`). The number is parsed as-is; `parseRun` bridges both. */
export const ManifestPrSchema = z.union([z.number(), PrSchema]).optional().catch(undefined);

/** The three stages only /shipit-followup (watch-pr-comments.js) writes:
 * `01-collect.json`, `02-triage.json` and `04-publish.json`. Its address stage
 * reuses FixSchema and its gate reuses GateSchema. */
export const CollectSchema = z
  .object({
    on_branch: str(),
    head_sha: str(),
    base_branch: str(),
    tree_clean: bool(),
    pr_state: str(),
    comments: z
      .array(
        z
          .object({
            id: str(),
            author: str(),
            body: str(),
            file: str(),
            line: num(),
            thread: str(),
            resolved: bool(),
            is_review_body: bool(),
          })
          .catch({}),
      )
      .optional()
      .catch(undefined),
    blocked_reason: str(),
  })
  .optional()
  .catch(undefined);

export const TRIAGE_KINDS = [
  "code_change",
  "question",
  "already_addressed",
  "disagree",
  "acknowledge",
] as const;

export const TriageSchema = z
  .object({
    items: z
      .array(
        z
          .object({
            id: str(),
            kind: z.enum(TRIAGE_KINDS).optional().catch(undefined),
            ask: str(),
            file: str(),
            line: num(),
            change: str(),
            reply: str(),
            evidence: str(),
          })
          .catch({}),
      )
      .optional()
      .catch(undefined),
    summary: str(),
  })
  .optional()
  .catch(undefined);

export const PublishSchema = z
  .object({
    pushed: bool(),
    commit_sha: str(),
    replies_posted: num(),
    failures: strs(),
  })
  .optional()
  .catch(undefined);

export const ArchiveSchema = z
  .object({
    manifest_path: str(),
    symlink_path: str(),
    artifacts_found: strs(),
    missing_artifacts: strs(),
  })
  .optional()
  .catch(undefined);

export const ManifestCountsSchema = z
  .object({
    lenses_run: strs(),
    findings_total: num(),
    findings_by_severity: z
      .object({ blocker: num(), major: num(), minor: num(), unknown: num() })
      .optional()
      .catch(undefined),
    findings_by_lens: z.record(z.string(), z.number()).optional().catch(undefined),
    must_fix: num(),
    deferred: num(),
    dropped: num(),
    fix_cycles: num(),
    slop_removed: num(),
    tests_removed: num(),
    tasks_implemented: num(),
    criteria_total: num(),
    criteria_proven: num(),
    // Added with the plugin release; absent on older runs. Computed by the
    // pipeline from what ran, so `implement_attempts - tasks_implemented` is
    // the implement retries and `gates_failed` counts red gate runs.
    gate_runs: num(),
    gates_failed: num(),
    implement_attempts: num(),
    fix_attempts: num(),
    verify_attempts: num(),
  })
  .optional()
  .catch(undefined);

/**
 * Every status `finish()` can write, from both workflows: task-pipeline.js
 * and watch-pr-comments.js (`addressed`, `nothing_to_do`). An unknown value
 * still degrades to `undefined` rather than throwing.
 */
export const RUN_STATUSES = [
  "pr_opened",
  "needs_review",
  "stopped_early",
  "needs_input",
  "blocked",
  "pr_failed",
  "budget_exhausted",
  "crashed",
  "baseline_red",
  "addressed",
  "nothing_to_do",
] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

/** One `manifest.stage_records[]` entry: the identity facts nodes.jsonl also
 * carries, rolled up per stage. Optional throughout - absent on older runs. */
export const StageRecordSchema = z
  .object({
    stage: str(),
    type: str(),
    model: str(),
    effort: str(),
    agent_type: str(),
    task_id: str(),
    cycle: cycleValue(),
    ok: bool(),
  })
  .catch({});

export const ManifestSchema = z
  .object({
    status: z.enum(RUN_STATUSES).optional().catch(undefined),
    run_id: str(),
    task: str(),
    repo: str(),
    base_sha: str(),
    gate_command: str(),
    stages: strs(),
    // Whole-run `budget.spent()` delta, captured once in `finish()`. Not
    // attributable to any single stage - see NodeFactSchema's own note on why
    // per-stage cost isn't recorded here.
    tokens_total: num(),
    // Added with the plugin release, all optional. `started_at` comes from the
    // caller (the script cannot read the clock); prefer it over the run id.
    started_at: str(),
    strong_model: str(),
    budget_total: num(),
    reason: str(),
    resumed_from: str(),
    hydrated_stages: strs(),
    stage_records: z.array(StageRecordSchema).optional().catch(undefined),
    counts: ManifestCountsSchema,
    plan: PlanSchema,
    impl: ImplementSchema,
    reviews: z.array(ReviewSchema).optional().catch(undefined),
    judge: JudgeSchema,
    verify: VerifySchema,
    pr: ManifestPrSchema,
    // Follow-up runs (watch-pr-comments.js) also record the branch they pushed to.
    branch: str(),
    // `finish()` in task-pipeline.js also spreads a top-level `scores: judge.scores`
    // into the rollup for a pr_opened run - redundant with `judge.scores`, kept as
    // a defensive passthrough rather than assumed absent.
    scores: z
      .object({
        criteria_met: num(),
        correctness: num(),
        fits_codebase: num(),
        simplicity: num(),
        test_value: num(),
      })
      .optional()
      .catch(undefined),
  })
  .catch({});

export type Manifest = z.infer<typeof ManifestSchema>;
export type ManifestCounts = z.infer<typeof ManifestCountsSchema>;
export type Setup = z.infer<typeof SetupSchema>;
export type Locate = z.infer<typeof LocateSchema>;
export type Plan = z.infer<typeof PlanSchema>;
export type PlanTask = z.infer<typeof PlanTaskSchema>;
export type Implement = z.infer<typeof ImplementSchema>;
export type Gate = z.infer<typeof GateSchema>;
export type Deslop = z.infer<typeof DeslopSchema>;
export type TestDeslop = z.infer<typeof TestDeslopSchema>;
// `ReviewSchema` itself is `.optional()` (a review artifact can be entirely
// absent), but every array of them (`reviewLenses` in `lib/derive.ts`) only
// ever holds fully-parsed entries - `parseRun` filters out the `undefined`
// case before pushing. `NonNullable` describes that actual runtime shape.
export type Review = NonNullable<z.infer<typeof ReviewSchema>>;
export type ReviewFinding = z.infer<typeof ReviewFindingSchema>;
export type Judge = z.infer<typeof JudgeSchema>;
export type JudgeMustFix = z.infer<typeof JudgeMustFixSchema>;
export type Fix = z.infer<typeof FixSchema>;
export type FixResolution = z.infer<typeof FixResolutionSchema>;
export type Verify = z.infer<typeof VerifySchema>;
export type VerifyVerdict = z.infer<typeof VerifyVerdictSchema>;
export type Pr = z.infer<typeof PrSchema>;
export type Collect = z.infer<typeof CollectSchema>;
export type Triage = z.infer<typeof TriageSchema>;
export type Publish = z.infer<typeof PublishSchema>;
export type Archive = z.infer<typeof ArchiveSchema>;
export type StageRecord = z.infer<typeof StageRecordSchema>;

/** Timeline.jsonl line shape: `{"stage": "<name>", "at": "<ISO8601>"}`, plus
 * optional fields newer runs add: `event` ("completed"), `artifact` (the
 * stage's file, relative to the run dir), `type`, `model`, `effort`, and `ok`
 * (the stage's own verdict where it has one: gate/verify `passed`, judge `pass`). */
export const TimelineEntrySchema = z
  .object({
    stage: str(),
    at: str(),
    event: str(),
    artifact: str(),
    type: str(),
    model: str(),
    effort: str(),
    ok: bool(),
  })
  .catch({});
export type TimelineEntry = z.infer<typeof TimelineEntrySchema>;

/**
 * nodes.jsonl line shape - either a `{id, event:"started", at}` line (written
 * by the stage's own agent as its first action) or an identity/relationship
 * fact line (written by `persist()` once the stage's agent returns). A table
 * of contents, not a data dump: never carries the artifact body, only where
 * to find it (`artifactPath`) and how this stage relates to the others
 * (`parentIds`/`groupId`). A fact line has no `at` of its own - it shares the
 * same id with a `timeline.jsonl` entry, which already carries the
 * completion timestamp.
 */
export const NodeFactSchema = z
  .object({
    id: str(),
    event: z.enum(["started"]).optional().catch(undefined),
    at: str(),
    type: str(),
    model: str(),
    effort: str(),
    agentType: str(),
    workflowPhase: str(),
    groupId: str(),
    parentIds: strs(),
    // A number for the review/judge/fix cycles, a string such as "verify-a1" for
    // the delta review a verify-catch fix triggers (`reviewLens(..., 'verify-a1')`
    // in task-pipeline.js). Both shapes are real; neither is a degraded field.
    cycle: cycleValue(),
    attempt: str(),
    taskId: str(),
    target: str(),
    artifactPath: str(),
    label: str(),
  })
  .catch({});
export type NodeFact = z.infer<typeof NodeFactSchema>;

/**
 * The flat per-run stage shape every UI panel (registry facts, timeline,
 * pipeline graph, ledger, stage inspector) consumes - reconstructed from the
 * real artifact files in `lib/runs.ts`, not read directly off disk in this
 * shape. `detail` is deliberately untyped here: it holds one of the schemas
 * above depending on `type`, already parsed and defaulted, plus an optional
 * `evidenceGap`/`note`/`findingSummary` when the artifact itself was missing.
 */
export type StageType =
  | "setup"
  | "locate"
  | "plan"
  | "implement"
  | "gate"
  | "deslop"
  | "deslop-tests"
  | "review"
  | "judge"
  | "fix"
  | "verify"
  | "pr";
export type Phase = "kickoff" | "implement" | "cleanup" | "review-loop" | "verify" | "ship";
export type StageStatus = "pass" | "fail" | "info" | "running";

/** Key into `Run.reviewLenses` for the review lenses of one cycle. A numeric
 * cycle is a judge cycle (`judge_c0`); a string cycle names the delta review
 * after a verify-catch fix (`review_cverify-a1`) - there is no judge for it. */
export function reviewLensKey(cycle: number | string | undefined): string {
  return typeof cycle === "string" ? `review_c${cycle}` : `judge_c${cycle ?? 0}`;
}

export interface Stage {
  id: string;
  phase: Phase;
  type: StageType;
  label: string;
  status: StageStatus;
  at: string | null;
  attempt?: string;
  /** A judge/review/fix cycle number, or a string like "verify-a1" for the delta
   * review after a verify-catch fix. */
  cycle?: number | string;
  target?: string;
  summary: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  detail: any;
  /** Declared facts from nodes.jsonl - absent on runs parsed via the pre-nodes.jsonl
   * fallback path, or on a stage type that predates this field. */
  model?: string;
  effort?: string;
  groupId?: string;
  parentIds?: string[];
}

/** A stage in the pipeline's fixed skeleton that hasn't started yet - derived
 * purely from `parentIds`/the known shape, never written to disk. Distinct
 * from a `Stage` with an `evidenceGap`: "not reached yet" is not "missing
 * when it should exist." */
export interface PendingStage {
  id: string;
  phase: Phase;
  type: StageType;
  label: string;
}

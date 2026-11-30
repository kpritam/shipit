import {
  ArchiveSchema,
  CollectSchema,
  DeslopSchema,
  FixSchema,
  GateSchema,
  ImplementSchema,
  JudgeSchema,
  LocateSchema,
  ManifestSchema,
  NodeFactSchema,
  PlanSchema,
  PrSchema,
  PublishSchema,
  ReviewSchema,
  SetupSchema,
  TestDeslopSchema,
  TimelineEntrySchema,
  TriageSchema,
  VerifySchema,
  reviewLensKey,
} from "./schema";
import type {
  Archive,
  Manifest,
  NodeFact,
  Phase,
  PendingStage,
  Review,
  Stage,
  StageStatus,
  StageType,
} from "./schema";

/**
 * Reconstructs the flat `Stage[]` list the ported UI (registry facts, pipeline
 * graph, timeline, ledger, stage inspector) consumes, from the real artifact
 * files task-pipeline.js writes. This is pure and dependency-injected (no
 * `node:fs` here) so it is unit-testable against fixtures; `lib/runs.ts`
 * supplies the real filesystem-backed `readArtifact`.
 *
 * Two ways in, chosen per run rather than per field:
 *  - If `nodes.jsonl` has content, stage identity and relationships come from
 *    its declared facts directly (§ "declared-nodes path" below) - no id
 *    string is ever decoded.
 *  - Otherwise (any run written before that file existed), the original
 *    `classify()`-by-regex path runs exactly as it always has. There is no
 *    way to backfill `nodes.jsonl` for an already-completed old run, so this
 *    fallback is permanent, not a migration step to delete later.
 *
 * The control-room prototype was built against a hand-curated fixture
 * (not included in this repo) whose field names are a
 * simplified gloss on the real schemas in some places - e.g. `judge.must_fix[]`
 * there carries one `summary` string, where the real JUDGE schema (and this
 * app's `JudgeSchema`) carries separate `change`/`why`; `pr.url`/`pr.commitSha`
 * there vs. the real `pr_url`/`commit_sha`; `deferred_count`/`dropped_count`
 * there vs. the real `deferred[]`/`dropped[]` arrays. The UI components ported
 * from the prototype read the fixture's field names verbatim (that IS the
 * "do not deviate" port), so this module bridges real data into exactly those
 * field names rather than changing a single line of ported UI code. Both
 * paths below share the same three bridging helpers so this stays true
 * regardless of which path built a given `Stage`.
 */

export type ReadArtifact = (relPath: string) => Promise<unknown | undefined>;

export interface GateFile {
  /** The gate label, e.g. "implement-t1-a1", "post-deslop", "fix-verify-a1-a1". */
  label: string;
  jsonRelPath: string;
  logRelPath: string;
}

export interface RawRunInputs {
  manifestRaw: unknown;
  timelineRaw: string | undefined;
  /** New, optional: `nodes.jsonl` content. Absent/empty on any run written
   * before this field existed - `parseRun` falls back to the regex path. */
  nodesRaw?: string | undefined;
  archiveRaw: unknown;
  /** Every file under `gates/`, already split into label + paths by `lib/runs.ts`.
   * Only consulted by the fallback path - the declared-nodes path reads a gate's
   * own `artifactPath` straight off its node fact. */
  gateFiles: GateFile[];
  readArtifact: ReadArtifact;
}

const GATE_TARGET_OVERRIDES: Record<string, string> = {
  "post-deslop": "deslop",
  "post-test-deslop": "deslop-tests",
};

/** `persist()`/`keep()` in task-pipeline.js mix colon- and dash-joined stage
 * names ("judge:c0" vs "fix-c0-a1"); every id used anywhere in this app is the
 * dash-only normalized form. Only relevant to the fallback path - ids declared
 * in `nodes.jsonl` are dash-only at the source and never need this. */
function normalizeStageName(raw: string): string {
  return raw.replaceAll(":", "-");
}

type Classified =
  | { type: "setup" }
  | { type: "locate"; axis: string }
  | { type: "plan" }
  | { type: "implement"; taskId: string; attempt: string }
  | { type: "deslop" }
  | { type: "deslop-tests" }
  | { type: "review"; lens: string; cycle: number }
  | { type: "judge"; cycle: number }
  | { type: "fix"; cycle: number; attempt: string; kind: "cycle" }
  | { type: "fix"; verifyAttempt: number; attempt: string; kind: "verify" }
  | { type: "verify"; attempt: string }
  | { type: "pr" }
  | { type: "gate"; label: string; target: string };

function classify(id: string): Classified | null {
  if (id === "setup") {
    return { type: "setup" };
  }
  if (id === "plan") {
    return { type: "plan" };
  }
  if (id === "deslop") {
    return { type: "deslop" };
  }
  if (id === "deslop-tests") {
    return { type: "deslop-tests" };
  }
  if (id === "pr") {
    return { type: "pr" };
  }

  let m = /^implement-(.+)-a(\d+)$/.exec(id);
  if (m) {
    return { type: "implement", taskId: m[1]!, attempt: `a${m[2]}` };
  }

  m = /^judge-c(\d+)$/.exec(id);
  if (m) {
    return { type: "judge", cycle: Number(m[1]) };
  }

  m = /^fix-verify-a(\d+)-a(\d+)$/.exec(id);
  if (m) {
    return { type: "fix", verifyAttempt: Number(m[1]), attempt: `a${m[2]}`, kind: "verify" };
  }

  m = /^fix-c(\d+)-a(\d+)$/.exec(id);
  if (m) {
    return { type: "fix", cycle: Number(m[1]), attempt: `a${m[2]}`, kind: "cycle" };
  }

  m = /^verify-a(\d+)$/.exec(id);
  if (m) {
    return { type: "verify", attempt: `a${m[1]}` };
  }

  m = /^gate-(.+)$/.exec(id);
  if (m) {
    const label = m[1]!;
    return { type: "gate", label, target: GATE_TARGET_OVERRIDES[label] ?? label };
  }

  return null;
}

function phaseForType(type: StageType, targetPhase?: Phase): Phase {
  switch (type) {
    case "setup":
    case "locate":
    case "plan": {
      return "kickoff";
    }
    case "implement": {
      return "implement";
    }
    case "deslop":
    case "deslop-tests": {
      return "cleanup";
    }
    case "review":
    case "judge": {
      return "review-loop";
    }
    case "fix": {
      return targetPhase ?? "review-loop";
    }
    case "verify": {
      return "verify";
    }
    case "pr": {
      return "ship";
    }
    case "gate": {
      return targetPhase ?? "kickoff";
    }
  }
}

function statusFrom(passed: boolean | undefined, fallback: StageStatus = "info"): StageStatus {
  if (passed === true) {
    return "pass";
  }
  if (passed === false) {
    return "fail";
  }
  return fallback;
}

function truncate(s: string | undefined, n: number): string {
  const t = (s ?? "").trim();
  if (t.length <= n) {
    return t;
  }
  return t.slice(0, n - 1).trimEnd() + "…";
}

function humanizeTarget(target: string): string {
  return target.replaceAll("-", " ");
}

/* ------------------------------------------------------------------ *
 * Bridging helpers - the fixture-shaped fields the ported UI reads,
 * factored out so both the fallback and declared-nodes paths produce
 * byte-identical `detail` shapes from the same real schema.
 * ------------------------------------------------------------------ */

function bridgeJudgeDetail(judge: NonNullable<ReturnType<(typeof JudgeSchema)["parse"]>>) {
  const mustFix = judge.must_fix ?? [];
  const deferred = judge.deferred ?? [];
  const dropped = judge.dropped ?? [];
  return {
    ...judge,
    must_fix: mustFix.map((m) => ({
      ...m,
      summary: [m.change, m.why].filter(Boolean).join(" — "),
    })),
    deferred_count: deferred.length,
    dropped_count: dropped.length,
    deferred_examples: deferred.map((d) => [d.what, d.why].filter(Boolean).join(" — ")),
  };
}

function bridgeVerifyDetail(verify: NonNullable<ReturnType<(typeof VerifySchema)["parse"]>>) {
  const verdicts = verify.verdicts ?? [];
  const proven = verdicts.filter((v) => v.verdict === "proven").length;
  return {
    ...verify,
    criteria_total: verdicts.length,
    criteria_proven: proven,
    sample_verdicts: verdicts.map((v) => ({ criterion: v.criterion, observed: v.observed })),
  };
}

function bridgeTestDeslopDetail(
  testDeslop: NonNullable<ReturnType<(typeof TestDeslopSchema)["parse"]>>,
) {
  return {
    ...testDeslop,
    kept_examples: (testDeslop.kept ?? []).map((k) => [k.file, k.why].filter(Boolean).join(": ")),
  };
}

/* ------------------------------------------------------------------ *
 * nodes.jsonl parsing
 * ------------------------------------------------------------------ */

interface NodeFacts {
  /** id -> the `started` event's own `at` (may be undefined if the line was
   * malformed). A stage with an entry here and no entry in `facts` is,
   * unambiguously, currently running. */
  started: Map<string, string | undefined>;
  /** ids that got a full identity/relationship fact line, in the order those
   * lines were appended - i.e. real execution order, concurrent siblings
   * included. */
  order: string[];
  facts: Map<string, NodeFact>;
}

function parseNodeFacts(nodesRaw: string | undefined): NodeFacts {
  const started = new Map<string, string | undefined>();
  const order: string[] = [];
  const facts = new Map<string, NodeFact>();
  for (const line of (nodesRaw ?? "").split("\n")) {
    if (!line.trim()) {
      continue;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    const n = NodeFactSchema.parse(parsed);
    if (!n.id) {
      continue;
    }
    if (n.event === "started") {
      started.set(n.id, n.at);
      continue;
    }
    if (!facts.has(n.id)) {
      order.push(n.id);
    }
    facts.set(n.id, n);
  }
  return { started, order, facts };
}

const PENDING_SKELETON: { type: StageType; label: string }[] = [
  { type: "setup", label: "Setup & baseline" },
  { type: "locate", label: "Locate" },
  { type: "plan", label: "Plan" },
  { type: "implement", label: "Implement" },
  { type: "deslop", label: "Deslop" },
  { type: "deslop-tests", label: "Deslop tests" },
  { type: "review", label: "Review" },
  { type: "judge", label: "Judge" },
  { type: "verify", label: "Verify" },
  { type: "pr", label: "Pull request" },
];

/** The fixed skeleton types with zero stages yet, after the last type that
 * has at least one - a coarse "what's next," not a branch-aware simulation
 * of exactly how many implement tasks or fix cycles remain (those are only
 * knowable once the stages that decide them have already run). */
function computePending(stages: Stage[]): PendingStage[] {
  const present = new Set(stages.map((s) => s.type));
  let lastPresentIdx = -1;
  PENDING_SKELETON.forEach((s, i) => {
    if (present.has(s.type)) {
      lastPresentIdx = i;
    }
  });
  const pending: PendingStage[] = [];
  for (const s of PENDING_SKELETON.slice(lastPresentIdx + 1)) {
    if (present.has(s.type)) {
      continue;
    }
    pending.push({
      id: `pending-${s.type}`,
      phase: phaseForType(s.type),
      type: s.type,
      label: s.label,
    });
  }
  return pending;
}

export interface ParsedRun {
  manifest: Manifest;
  stages: Stage[];
  archive: Archive;
  /** `judge_c<cycle>` -> every lens's review for that cycle, for the Stage
   * Inspector's "raw lens findings this cycle" section - never its own node. */
  reviewLenses: Record<string, Review[]>;
  /** Bridged pr fields the UI reads at the run level (camelCase, prNumber
   * derived from the PR URL - neither exists in the real PR schema). */
  pr: { url: string; branch: string; base: string; commitSha: string; title: string } | null;
  prNumber: number | null;
  /** The fixed skeleton's remaining, not-yet-started stages - see
   * `computePending`. Empty once the run has finished (nothing to add if
   * every fixed type already has a stage). */
  pending: PendingStage[];
}

/** `manifest.pr` is the `pr` stage's object for a /shipit run and a bare PR
 * number for a /shipit-followup run (which never opens a PR, only pushes to
 * one). Both become the same two fields the UI reads: `pr` carries what the
 * manifest recorded (a number-only manifest has no URL, so `url` stays empty
 * and nothing links out) and `prNumber` is the number itself. */
export function bridgeManifestPr(manifest: Manifest): {
  pr: ParsedRun["pr"];
  prNumber: number | null;
} {
  const raw = manifest.pr;
  if (typeof raw === "number") {
    const prNumber = Number.isInteger(raw) && raw > 0 ? raw : null;
    return {
      prNumber,
      pr: prNumber
        ? { url: "", branch: manifest.branch ?? "", base: "", commitSha: "", title: "" }
        : null,
    };
  }
  if (!raw) {
    return { pr: null, prNumber: null };
  }
  return {
    prNumber: raw.pr_url ? Number(/\/pulls?\/(\d+)/.exec(raw.pr_url)?.[1]) || null : null,
    pr: {
      url: raw.pr_url ?? "",
      branch: raw.branch ?? "",
      base: raw.base ?? "",
      commitSha: raw.commit_sha ?? "",
      title: raw.title ?? "",
    },
  };
}

export async function parseRun(input: RawRunInputs): Promise<ParsedRun> {
  const manifest = ManifestSchema.parse(input.manifestRaw ?? {});
  const archive = ArchiveSchema.parse(input.archiveRaw) ?? {};

  const timelineAt = new Map<string, string>();
  for (const line of (input.timelineRaw ?? "").split("\n")) {
    if (!line.trim()) {
      continue;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    const entry = TimelineEntrySchema.parse(parsed);
    if (entry.stage && entry.at && !timelineAt.has(normalizeStageName(entry.stage))) {
      timelineAt.set(normalizeStageName(entry.stage), entry.at);
    }
  }

  const nodeFacts = parseNodeFacts(input.nodesRaw);
  const planTaskTitle = new Map((manifest.plan?.tasks ?? []).map((t) => [t.id, t.title]));

  const { stages, reviewLenses } = nodeFacts.facts.size
    ? await buildFromDeclaredNodes(
        nodeFacts,
        input.readArtifact,
        manifest,
        timelineAt,
        planTaskTitle,
      )
    : await buildFromFallback(input, manifest, timelineAt, planTaskTitle);

  // A finished-but-incomplete run (blocked/needs_input/baseline_red) has an
  // absent `manifest.status` only while genuinely in progress - once it's
  // finished, the skeleton types it never reached stay missing forever, and
  // that must not read as "still coming."
  const pending = manifest.status ? [] : computePending(stages);

  const { pr, prNumber } = bridgeManifestPr(manifest);

  return {
    manifest,
    stages,
    archive,
    reviewLenses,
    pending,
    pr,
    prNumber,
  };
}

/* ------------------------------------------------------------------ *
 * Follow-up stages - what watch-pr-comments.js writes for collect,
 * triage and publish.
 * ------------------------------------------------------------------ */

type StageCommon = Pick<
  Stage,
  "id" | "model" | "effort" | "groupId" | "parentIds" | "attempt" | "cycle" | "target" | "at"
>;

function collectStage(common: StageCommon, collect: ReturnType<typeof CollectSchema.parse>): Stage {
  const comments = collect?.comments ?? [];
  const open = comments.filter((c) => !c.resolved).length;
  return {
    ...common,
    phase: "kickoff",
    type: "setup",
    label: "Collect PR comments",
    status: collect ? statusFrom(collect.tree_clean) : "info",
    summary: collect
      ? `${open} of ${comments.length} comment(s) unresolved on ${collect.on_branch ?? "an unrecorded branch"}.${
          collect.tree_clean === false ? " Working tree was not clean." : ""
        }`
      : "Collect artifact not recorded.",
    detail: collect ?? { evidenceGap: true, note: "No collect artifact was found for this run." },
  };
}

function triageStage(common: StageCommon, triage: ReturnType<typeof TriageSchema.parse>): Stage {
  const items = triage?.items ?? [];
  const changes = items.filter((i) => i.kind === "code_change").length;
  return {
    ...common,
    phase: "kickoff",
    type: "plan",
    label: "Triage comments",
    status: triage ? "pass" : "info",
    summary: triage
      ? `${items.length} comment(s) triaged: ${changes} code change(s), ${items.length - changes} reply-only.`
      : "Triage artifact not recorded.",
    detail: triage ?? { evidenceGap: true, note: "No triage artifact was found for this run." },
  };
}

function publishStage(common: StageCommon, publish: ReturnType<typeof PublishSchema.parse>): Stage {
  return {
    ...common,
    phase: "ship",
    type: "pr",
    label: "Publish replies",
    status: publish ? (publish.failures?.length ? "fail" : "pass") : "info",
    summary: publish
      ? `${publish.pushed ? "Pushed" : "Nothing pushed"}; ${publish.replies_posted ?? 0} repl${
          publish.replies_posted === 1 ? "y" : "ies"
        } posted${publish.failures?.length ? `, ${publish.failures.length} failure(s)` : ""}.`
      : "Publish artifact not recorded.",
    detail: publish ?? { evidenceGap: true, note: "No publish artifact was found for this run." },
  };
}

/* ------------------------------------------------------------------ *
 * Declared-nodes path - identity and relationships come straight from
 * nodes.jsonl fields, never decoded from an id string.
 * ------------------------------------------------------------------ */

async function buildFromDeclaredNodes(
  nodeFacts: NodeFacts,
  readArtifact: ReadArtifact,
  manifest: Manifest,
  timelineAt: Map<string, string>,
  planTaskTitle: Map<string | undefined, string | undefined>,
): Promise<{ stages: Stage[]; reviewLenses: Record<string, Review[]> }> {
  const stages: Stage[] = [];
  const reviewLenses: Record<string, Review[]> = {};

  const artifactPaths = [
    ...new Set(
      nodeFacts.order
        .map((id) => nodeFacts.facts.get(id)!.artifactPath)
        .filter((p): p is string => Boolean(p)),
    ),
  ];
  const artifactResults = await Promise.all(artifactPaths.map((p) => readArtifact(p)));
  const rawByPath = new Map(artifactPaths.map((p, i) => [p, artifactResults[i]]));

  for (const id of nodeFacts.order) {
    const n = nodeFacts.facts.get(id)!;
    const type = n.type as StageType | undefined;
    if (!type) {
      continue;
    }
    // `at` lives in `common` so every push below inherits it without
    // repeating the lookup - none of the per-type blocks set their own `at`.
    const common = {
      id,
      model: n.model,
      effort: n.effort,
      groupId: n.groupId,
      parentIds: n.parentIds,
      attempt: n.attempt,
      cycle: n.cycle,
      // task-pipeline.js names a gate's target; watch-pr-comments.js does not,
      // but a gate's only parent is the stage it ran after.
      target: n.target ?? (type === "gate" ? n.parentIds?.[0] : undefined),
      at: timelineAt.get(id) ?? null,
    };
    const artifactPath = n.artifactPath;
    const raw = artifactPath ? rawByPath.get(artifactPath) : undefined;

    if (type === "gate") {
      const gate = GateSchema.parse(raw);
      const target = n.target ?? id;
      const targetStage = stages.find((s) => s.id === target);
      stages.push({
        ...common,
        phase: phaseForType("gate", targetStage?.phase),
        type: "gate",
        label: `Gate — ${humanizeTarget(target)}`,
        status: gate ? statusFrom(gate.passed) : "info",
        summary: gate
          ? `${gate.command ?? manifest.gate_command ?? "gate"} — ${gate.passed ? "passed" : "failed"}.`
          : "Gate result not recorded.",
        detail: gate
          ? { ...gate }
          : {
              evidenceGap: true,
              note: "No gate artifact was found for this stage.",
              command: manifest.gate_command,
            },
      });
      continue;
    }

    // Follow-up runs (watch-pr-comments.js) reuse the setup/plan/pr stage types
    // for collect/triage/publish but write different artifacts; read each with
    // its own schema so none of them is mistaken for a baseline or a PR open.
    if (type === "setup" && id === "collect") {
      stages.push(collectStage(common, CollectSchema.parse(raw)));
      continue;
    }

    if (type === "plan" && id === "triage") {
      stages.push(triageStage(common, TriageSchema.parse(raw)));
      continue;
    }

    if (type === "pr" && id === "publish") {
      stages.push(publishStage(common, PublishSchema.parse(raw)));
      continue;
    }

    if (type === "setup") {
      const setup = SetupSchema.parse(raw);
      stages.push({
        ...common,
        phase: "kickoff",
        type: "setup",
        label: "Setup & baseline",
        status: setup ? statusFrom(setup.baseline_passed) : "info",
        summary: setup
          ? `Baseline ${setup.baseline_passed ? "green" : "RED"}. Sized as ${setup.size ?? "unclassified"}.`
          : "Setup artifact not recorded.",
        detail: setup ?? { evidenceGap: true, note: "No setup artifact was found for this run." },
      });
      continue;
    }

    if (type === "locate") {
      const locate = LocateSchema.parse(raw);
      const axisLabel = id.replace(/^locate-/, "");
      stages.push({
        ...common,
        phase: "kickoff",
        type: "locate",
        label: `Locate — ${axisLabel}`,
        status: locate ? "pass" : "info",
        summary: locate
          ? `${locate.files?.length ?? 0} file(s) found.`
          : "Locate artifact not recorded.",
        detail: locate ?? {
          evidenceGap: true,
          note: "No locate artifact was found for this axis.",
        },
      });
      continue;
    }

    if (type === "plan") {
      const plan = PlanSchema.parse(raw);
      const taskCount = plan?.tasks?.length ?? 0;
      stages.push({
        ...common,
        phase: "kickoff",
        type: "plan",
        label: "Plan",
        status: plan ? "pass" : "info",
        summary: plan ? `${taskCount} task(s) planned.` : "Plan artifact not recorded.",
        detail: plan ?? { evidenceGap: true, note: "No plan artifact was found for this run." },
      });
      continue;
    }

    if (type === "implement") {
      const implement = ImplementSchema.parse(raw);
      const title = n.taskId ? planTaskTitle.get(n.taskId) : undefined;
      stages.push({
        ...common,
        phase: "implement",
        type: "implement",
        label: `Implement — ${n.taskId ?? "?"}${title ? `: ${title}` : ""}`,
        status: implement
          ? statusFrom(implement.status ? implement.status === "success" : undefined, "fail")
          : "info",
        summary: implement
          ? `${implement.changed_files?.length ?? 0} file(s) changed. ${truncate(implement.diff_summary, 140)}`
          : "Gate passed; stage artifact was not retained.",
        detail: implement ?? {
          evidenceGap: true,
          note: `${artifactPath ?? "artifact"} is missing; only the paired gate result survives.`,
        },
      });
      continue;
    }

    if (type === "deslop") {
      const deslop = DeslopSchema.parse(raw);
      const removed = deslop?.removed?.length ?? 0;
      stages.push({
        ...common,
        phase: "cleanup",
        type: "deslop",
        label: "Deslop",
        status: deslop ? "pass" : "info",
        summary: deslop
          ? removed > 0
            ? `${removed} item(s) removed. Net ${deslop.net_lines_delta ?? 0} lines.`
            : "Removed nothing this run."
          : "Deslop artifact not recorded.",
        detail: deslop ?? { evidenceGap: true, note: "No deslop artifact was found for this run." },
      });
      continue;
    }

    if (type === "deslop-tests") {
      const testDeslop = TestDeslopSchema.parse(raw);
      const removed = testDeslop?.tests_removed ?? 0;
      stages.push({
        ...common,
        phase: "cleanup",
        type: "deslop-tests",
        label: "Deslop tests",
        status: testDeslop ? "pass" : "info",
        summary: testDeslop
          ? removed > 0
            ? `${removed} test(s) removed.`
            : "Removed no tests this run."
          : "Test-deslop artifact not recorded.",
        detail: testDeslop
          ? bridgeTestDeslopDetail(testDeslop)
          : { evidenceGap: true, note: "No test-deslop artifact was found for this run." },
      });
      continue;
    }

    if (type === "review") {
      const review = ReviewSchema.parse(raw);
      const findingsCount = review?.findings?.length ?? 0;
      const lensLabel = review?.lens ?? "?";
      stages.push({
        ...common,
        phase: "review-loop",
        type: "review",
        label: `Review — ${lensLabel}`,
        status: review ? "pass" : "info",
        summary: review ? `${findingsCount} finding(s).` : "Review artifact not recorded.",
        detail: review ?? {
          evidenceGap: true,
          note: "No review artifact was found for this lens.",
        },
      });
      if (review && n.cycle != null) {
        (reviewLenses[reviewLensKey(n.cycle)] ??= []).push(review);
      }
      continue;
    }

    if (type === "judge") {
      const judge = JudgeSchema.parse(raw);
      const mustFix = judge?.must_fix ?? [];
      const deferred = judge?.deferred ?? [];
      const dropped = judge?.dropped ?? [];
      stages.push({
        ...common,
        phase: "review-loop",
        type: "judge",
        label: `Judge — cycle ${n.cycle ?? 0}`,
        status: judge ? statusFrom(judge.pass) : "info",
        summary: judge
          ? `${judge.pass ? "PASS" : "FAIL"}. ${mustFix.length} must-fix, ${deferred.length} deferred, ${dropped.length} dropped.`
          : "Judge artifact not recorded.",
        detail: judge
          ? bridgeJudgeDetail(judge)
          : { evidenceGap: true, note: "No judge artifact was found for this cycle." },
      });
      continue;
    }

    if (type === "fix") {
      const fix = FixSchema.parse(raw);
      const resolutions = fix?.resolutions ?? [];
      const fixed = resolutions.filter((r) => r.action === "fixed").length;
      const rejected = resolutions.filter((r) => r.action === "rejected").length;
      const blocked = resolutions.filter((r) => r.action === "blocked").length;
      const isVerifyFix = id.startsWith("fix-verify-");
      const isAddress = id.startsWith("address-");
      stages.push({
        ...common,
        phase: isVerifyFix ? "verify" : isAddress ? "implement" : "review-loop",
        type: "fix",
        label: isVerifyFix
          ? "Fix — verify catch"
          : isAddress
            ? `Address comments — attempt ${(n.attempt ?? id.split("-a").at(-1) ?? "1").replace(/^a/, "")}`
            : `Fix — cycle ${n.cycle ?? 0}`,
        status: fix ? "pass" : "info",
        summary: fix
          ? `${fixed} fixed${rejected ? `, ${rejected} rejected` : ""}${blocked ? `, ${blocked} blocked` : ""}.`
          : "Fix artifact not recorded.",
        detail: fix ?? { evidenceGap: true, note: "No fix artifact was found for this attempt." },
      });
      continue;
    }

    if (type === "verify") {
      const verify = VerifySchema.parse(raw);
      stages.push({
        ...common,
        phase: "verify",
        type: "verify",
        label: `Verify — attempt ${(n.attempt ?? "a1").replace("a", "")}`,
        status: verify ? statusFrom(verify.passed) : "info",
        summary: verify
          ? `${verify.passed ? "PASSED" : "FAILED"}. ${(verify.verdicts ?? []).filter((v) => v.verdict === "proven").length}/${(verify.verdicts ?? []).length} criteria proven.`
          : "Verify artifact not recorded.",
        detail: verify
          ? bridgeVerifyDetail(verify)
          : { evidenceGap: true, note: "No verify artifact was found for this attempt." },
      });
      continue;
    }

    if (type === "pr") {
      const pr = PrSchema.parse(raw);
      stages.push({
        ...common,
        phase: "ship",
        type: "pr",
        label: "Pull request opened",
        status: pr?.pr_url ? "pass" : "fail",
        summary: pr?.pr_url
          ? `PR opened${pr.branch ? ` from ${pr.branch}` : ""}.`
          : "PR was not opened.",
        detail: pr
          ? { url: pr.pr_url, branch: pr.branch, base: pr.base, commitSha: pr.commit_sha }
          : { evidenceGap: true, note: "No PR artifact was found for this run." },
      });
      continue;
    }
  }

  /* A stage that got a `started` event but never got its fact line is,
   * unambiguously, currently running - overlay that onto any stage this loop
   * didn't already build (it can't have, since the loop only iterates
   * `nodeFacts.order`, which only holds ids that reached a fact line). Every
   * such id is a synthetic "running" stub: there is no artifact yet, so the
   * only real information is that it started. */
  for (const [id, startedAt] of nodeFacts.started) {
    if (nodeFacts.facts.has(id)) {
      continue;
    }
    const type = inferTypeFromId(id);
    if (!type) {
      continue;
    }
    stages.push({
      id,
      phase: phaseForType(type),
      type,
      label: humanizeTarget(id),
      ...runningFields(id),
      status: "running",
      at: startedAt ?? null,
      summary: "Running now.",
      detail: {},
    });
  }

  return { stages, reviewLenses };
}

/** What a still-running stage's id alone says about it, labelled the way the
 * finished stage will be. Ids not matched here keep their humanized form. */
function runningFields(id: string): Partial<Stage> {
  const review = /^review-(.+)-c(\d+)$/.exec(id);
  if (review) {
    return { label: `Review — ${review[1]}`, cycle: Number(review[2]) };
  }
  const locate = /^locate-(.+)$/.exec(id);
  if (locate) {
    return { label: `Locate — ${locate[1]}` };
  }
  const c = classify(id);
  switch (c?.type) {
    case "implement": {
      return { label: `Implement — ${c.taskId}`, attempt: c.attempt };
    }
    case "judge": {
      return { label: `Judge — cycle ${c.cycle}`, cycle: c.cycle };
    }
    case "fix": {
      return c.kind === "verify"
        ? { label: "Fix — verify catch", phase: "verify", attempt: c.attempt }
        : { label: `Fix — cycle ${c.cycle}`, cycle: c.cycle, attempt: c.attempt };
    }
    case "verify": {
      return { label: `Verify — attempt ${c.attempt.replace("a", "")}`, attempt: c.attempt };
    }
    default: {
      return {};
    }
  }
}

/** Only reached for a `started`-only id (no fact line yet) - the prefix is
 * enough to classify a still-running stage's type for display, since the id
 * itself was declared by the same orchestrator that will later write its
 * fact line with the real `type` field. */
function inferTypeFromId(id: string): StageType | null {
  if (
    id === "setup" ||
    id === "plan" ||
    id === "deslop" ||
    id === "deslop-tests" ||
    id === "pr" ||
    id === "archive"
  ) {
    return id === "archive" ? null : (id as StageType);
  }
  if (id.startsWith("locate-")) {
    return "locate";
  }
  if (id.startsWith("review-")) {
    return "review";
  }
  if (id.startsWith("judge-")) {
    return "judge";
  }
  if (id.startsWith("fix-")) {
    return "fix";
  }
  if (id.startsWith("verify-")) {
    return "verify";
  }
  if (id.startsWith("implement-")) {
    return "implement";
  }
  if (id.startsWith("gate-")) {
    return "gate";
  }
  return null;
}

/* ------------------------------------------------------------------ *
 * Fallback path - byte-for-byte the original regex/classify() behavior,
 * for any run written before nodes.jsonl existed.
 * ------------------------------------------------------------------ */

async function buildFromFallback(
  input: RawRunInputs,
  manifest: Manifest,
  timelineAt: Map<string, string>,
  planTaskTitle: Map<string | undefined, string | undefined>,
): Promise<{ stages: Stage[]; reviewLenses: Record<string, Review[]> }> {
  const gateByLabel = new Map(input.gateFiles.map((g) => [g.label, g]));

  // A run still in progress (finish()/archive is the pipeline's last stage) has
  // no manifest.json yet, so `manifest.stages` is empty; fall back to
  // timeline.jsonl's own stage names, in the order they completed.
  const stageSource = manifest.stages?.length ? manifest.stages : [...timelineAt.keys()];
  const rawIds: string[] = [];
  for (const s of stageSource) {
    const id = normalizeStageName(s);
    if (!id.startsWith("locate-") && !id.startsWith("review-")) {
      rawIds.push(id);
    }
  }
  const classified = rawIds.map((id) => ({ id, c: classify(id) }));

  const stages: Stage[] = [];
  const reviewLenses: Record<string, Review[]> = {};

  const gateEntries = classified.filter(
    (x): x is { id: string; c: Extract<Classified, { type: "gate" }> } => x.c?.type === "gate",
  );
  const gateRawByLabel = new Map(
    await Promise.all(
      gateEntries.map(async ({ c }) => {
        const file = gateByLabel.get(c.label);
        return [c.label, file ? await input.readArtifact(file.jsonRelPath) : undefined] as const;
      }),
    ),
  );

  for (const { id, c } of classified) {
    if (!c) {
      continue;
    }

    if (c.type === "gate") {
      const raw = gateRawByLabel.get(c.label);
      const gate = GateSchema.parse(raw);
      const targetStage = stages.find((s) => s.id === c.target);
      stages.push({
        id,
        phase: phaseForType("gate", targetStage?.phase),
        type: "gate",
        label: `Gate — ${humanizeTarget(c.target)}`,
        status: gate ? statusFrom(gate.passed) : "info",
        at: timelineAt.get(id) ?? null,
        target: c.target,
        summary: gate
          ? `${gate.command ?? manifest.gate_command ?? "gate"} — ${gate.passed ? "passed" : "failed"}.`
          : "Gate result not recorded.",
        detail: gate
          ? { ...gate }
          : {
              evidenceGap: true,
              note: "No gate artifact was found for this stage.",
              command: manifest.gate_command,
            },
      });
      continue;
    }

    if (c.type === "setup") {
      const raw = await input.readArtifact("00-setup.json");
      const setup = SetupSchema.parse(raw);
      stages.push({
        id,
        phase: "kickoff",
        type: "setup",
        label: "Setup & baseline",
        status: setup ? statusFrom(setup.baseline_passed) : "info",
        at: timelineAt.get(id) ?? null,
        summary: setup
          ? `Baseline ${setup.baseline_passed ? "green" : "RED"}. Sized as ${setup.size ?? "unclassified"}.`
          : "Setup artifact not recorded.",
        detail: setup ?? { evidenceGap: true, note: "No setup artifact was found for this run." },
      });
      continue;
    }

    if (c.type === "plan") {
      const raw = await input.readArtifact("02-plan.json");
      const plan = PlanSchema.parse(raw);
      const taskCount = plan?.tasks?.length ?? 0;
      stages.push({
        id,
        phase: "kickoff",
        type: "plan",
        label: "Plan",
        status: plan ? "pass" : "info",
        at: timelineAt.get(id) ?? null,
        summary: plan ? `${taskCount} task(s) planned.` : "Plan artifact not recorded.",
        detail: plan ?? { evidenceGap: true, note: "No plan artifact was found for this run." },
      });
      continue;
    }

    if (c.type === "implement") {
      const relPath = `03-implement.${c.taskId}.${c.attempt}.json`;
      const raw = await input.readArtifact(relPath);
      const implement = ImplementSchema.parse(raw);
      const title = planTaskTitle.get(c.taskId);
      stages.push({
        id,
        phase: "implement",
        type: "implement",
        label: `Implement — ${c.taskId}${title ? `: ${title}` : ""}`,
        status: implement
          ? statusFrom(implement.status ? implement.status === "success" : undefined, "fail")
          : "info",
        at: timelineAt.get(id) ?? null,
        attempt: c.attempt,
        summary: implement
          ? `${implement.changed_files?.length ?? 0} file(s) changed. ${truncate(implement.diff_summary, 140)}`
          : "Gate passed; stage artifact was not retained.",
        detail: implement ?? {
          evidenceGap: true,
          note: `archive.json marks ${relPath} as missing; only the paired gate result survives.`,
        },
      });
      continue;
    }

    if (c.type === "deslop") {
      const raw = await input.readArtifact("04-deslop.json");
      const deslop = DeslopSchema.parse(raw);
      const removed = deslop?.removed?.length ?? 0;
      stages.push({
        id,
        phase: "cleanup",
        type: "deslop",
        label: "Deslop",
        status: deslop ? "pass" : "info",
        at: timelineAt.get(id) ?? null,
        summary: deslop
          ? removed > 0
            ? `${removed} item(s) removed. Net ${deslop.net_lines_delta ?? 0} lines.`
            : "Removed nothing this run."
          : "Deslop artifact not recorded.",
        detail: deslop ?? { evidenceGap: true, note: "No deslop artifact was found for this run." },
      });
      continue;
    }

    if (c.type === "deslop-tests") {
      const raw = await input.readArtifact("04b-deslop-tests.json");
      const testDeslop = TestDeslopSchema.parse(raw);
      const removed = testDeslop?.tests_removed ?? 0;
      stages.push({
        id,
        phase: "cleanup",
        type: "deslop-tests",
        label: "Deslop tests",
        status: testDeslop ? "pass" : "info",
        at: timelineAt.get(id) ?? null,
        summary: testDeslop
          ? removed > 0
            ? `${removed} test(s) removed.`
            : "Removed no tests this run."
          : "Test-deslop artifact not recorded.",
        detail: testDeslop
          ? bridgeTestDeslopDetail(testDeslop)
          : { evidenceGap: true, note: "No test-deslop artifact was found for this run." },
      });
      continue;
    }

    if (c.type === "judge") {
      const raw = await input.readArtifact(`06-judge.c${c.cycle}.json`);
      const judge = JudgeSchema.parse(raw);
      stages.push({
        id,
        phase: "review-loop",
        type: "judge",
        label: `Judge — cycle ${c.cycle}`,
        cycle: c.cycle,
        status: judge ? statusFrom(judge.pass) : "info",
        at: timelineAt.get(id) ?? null,
        summary: judge
          ? `${judge.pass ? "PASS" : "FAIL"}. ${(judge.must_fix ?? []).length} must-fix, ${(judge.deferred ?? []).length} deferred, ${(judge.dropped ?? []).length} dropped.`
          : "Judge artifact not recorded.",
        detail: judge
          ? bridgeJudgeDetail(judge)
          : { evidenceGap: true, note: "No judge artifact was found for this cycle." },
      });

      // Attach this cycle's per-lens raw review findings, read directly - they
      // never become their own stage node, matching the prototype exactly.
      const lensNames = new Set<string>([
        "standards",
        "criteria",
        "correctness",
        "security",
        ...(manifest.counts?.lenses_run ?? []),
      ]);
      const lensRaws = await Promise.all(
        [...lensNames].map(async (lens) => {
          const perCycle = await input.readArtifact(`05-review.c${c.cycle}.${lens}.json`);
          // Pre-cycle-infix runs wrote one `05-review.<lens>.json` per lens with
          // no cycle distinction at all - confirmed on a real run
          // (20260902-143828) that has exactly this filename shape and real
          // findings inside it. Still worth showing, so fall back to it rather
          // than silently
          // dropping every finding a lens ever raised on that run.
          return perCycle ?? (await input.readArtifact(`05-review.${lens}.json`));
        }),
      );
      const lensReviews: Review[] = [];
      for (const r of lensRaws) {
        if (r == null) {
          continue;
        }
        const parsed = ReviewSchema.parse(r);
        if (parsed) {
          lensReviews.push(parsed);
        }
      }
      if (lensReviews.length) {
        reviewLenses[`judge_c${c.cycle}`] = lensReviews;
      }
      continue;
    }

    if (c.type === "fix") {
      const relPath =
        c.kind === "verify"
          ? `07-fix.verify-a${c.verifyAttempt}.${c.attempt}.json`
          : `07-fix.c${c.cycle}.${c.attempt}.json`;
      const raw = await input.readArtifact(relPath);
      const fix = FixSchema.parse(raw);
      const resolutions = fix?.resolutions ?? [];
      const fixed = resolutions.filter((r) => r.action === "fixed").length;
      const rejected = resolutions.filter((r) => r.action === "rejected").length;
      const blocked = resolutions.filter((r) => r.action === "blocked").length;
      stages.push({
        id,
        phase: c.kind === "verify" ? "verify" : "review-loop",
        type: "fix",
        label: c.kind === "verify" ? "Fix — verify catch" : `Fix — cycle ${c.cycle}`,
        cycle: c.kind === "cycle" ? c.cycle : undefined,
        attempt: c.attempt,
        status: fix ? "pass" : "info",
        at: timelineAt.get(id) ?? null,
        summary: fix
          ? `${fixed} fixed${rejected ? `, ${rejected} rejected` : ""}${blocked ? `, ${blocked} blocked` : ""}.`
          : "Fix artifact not recorded.",
        detail: fix ?? { evidenceGap: true, note: "No fix artifact was found for this attempt." },
      });
      continue;
    }

    if (c.type === "verify") {
      const raw = await input.readArtifact(`08-verify.${c.attempt}.json`);
      const verify = VerifySchema.parse(raw);
      const verdicts = verify?.verdicts ?? [];
      const proven = verdicts.filter((v) => v.verdict === "proven").length;
      stages.push({
        id,
        phase: "verify",
        type: "verify",
        // shortOf()/PipelineGraph rely on the literal substring "attempt" here.
        label: `Verify — attempt ${c.attempt.replace("a", "")}`,
        attempt: c.attempt,
        status: verify ? statusFrom(verify.passed) : "info",
        at: timelineAt.get(id) ?? null,
        summary: verify
          ? `${verify.passed ? "PASSED" : "FAILED"}. ${proven}/${verdicts.length} criteria proven.`
          : "Verify artifact not recorded.",
        detail: verify
          ? bridgeVerifyDetail(verify)
          : { evidenceGap: true, note: "No verify artifact was found for this attempt." },
      });
      continue;
    }

    if (c.type === "pr") {
      const raw = await input.readArtifact("09-pr.json");
      const pr = PrSchema.parse(raw);
      stages.push({
        id,
        phase: "ship",
        type: "pr",
        label: "Pull request opened",
        status: pr?.pr_url ? "pass" : "fail",
        at: timelineAt.get(id) ?? null,
        summary: pr?.pr_url
          ? `PR opened${pr.branch ? ` from ${pr.branch}` : ""}.`
          : "PR was not opened.",
        detail: pr
          ? { url: pr.pr_url, branch: pr.branch, base: pr.base, commitSha: pr.commit_sha }
          : { evidenceGap: true, note: "No PR artifact was found for this run." },
      });
      continue;
    }
  }

  return { stages, reviewLenses };
}

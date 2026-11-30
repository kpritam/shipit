import path from "node:path";
import type { Archive, Manifest, ManifestCounts, PendingStage, Review, Stage } from "./schema";
import type { ParsedRun } from "./parse-run";

/** Direct TS port of the prototype's `derive()`/`buildServices()`/`buildUnits()`
 * and its small formatting helpers, operating on the reconstructed `Stage[]`
 * instead of the prototype's hand-authored fixture. Pure, unit-tested. */

export interface Run {
  id: string;
  repo: string;
  prNumber: number | null;
  task: string;
  status: NonNullable<Manifest["status"]> | "in_progress";
  startedAt: string | null;
  finishedAt: string | null;
  gateCommand: string;
  baseSha: string;
  pr: ParsedRun["pr"];
  scores: NonNullable<Manifest["scores"]> | null;
  counts: NonNullable<ManifestCounts>;
  /** `false` means `manifest.counts` was never recorded at all - `counts`
   * above still holds `EMPTY_COUNTS` so every existing `c.x ?? 0` read
   * site keeps working, but a consumer choosing between "genuinely zero"
   * and "not recorded" (the Trends findings panel does) needs this to avoid
   * rendering an all-zero severity bar for a run that actually raised
   * findings - confirmed on a real run (20260902-143828) whose manifest.json
   * has no `counts` object at all. */
  hasCounts: boolean;
  planSummary: string;
  prSummary: string;
  archiveNote: string;
  stages: Stage[];
  reviewLenses: Record<string, Review[]>;
  /** Whole-run `budget.spent()` delta, captured once in `finish()` - null on
   * any run written before this field existed, not a genuine zero. */
  tokensTotal: number | null;
  /** The fixed skeleton's not-yet-started stages - empty once the run has
   * finished. See `parse-run.ts`'s `computePending`. */
  pending: PendingStage[];
}

const EMPTY_COUNTS: NonNullable<ManifestCounts> = {
  lenses_run: [],
  findings_total: 0,
  findings_by_severity: { blocker: 0, major: 0, minor: 0, unknown: 0 },
  findings_by_lens: {},
  must_fix: 0,
  deferred: 0,
  dropped: 0,
  fix_cycles: 0,
  slop_removed: 0,
  tests_removed: 0,
  tasks_implemented: 0,
  criteria_total: 0,
  criteria_proven: 0,
};

/** `runId` is `YYYYMMDD-HHMMSS`, read as UTC. It is the fallback start time for
 * runs whose manifest has no `started_at`. The skill mints the id with a plain
 * `date`, which is local time, so on a machine not set to UTC this fallback is
 * off by the zone offset; `started_at` (from `date -u`) is exact. Returns null
 * only if the id itself is malformed. */
export function parseRunIdToIso(runId: string): string | null {
  const m = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})$/.exec(runId);
  if (!m) {
    return null;
  }
  const [, y, mo, d, h, mi, s] = m;
  return `${y}-${mo}-${d}T${h}:${mi}:${s}Z`;
}

/** What `deriveRepoIdentity` returns when nothing on disk names the repo: a run
 * still in flight has no manifest yet, and the pipeline writes the repo path
 * nowhere else. It is its own group, never merged into a real repo by guess. */
export const UNRECORDED_REPO = "not-recorded";

/** Repo identity: `manifest.repo` is the pipeline's cwd when
 * it ran, which a future worktree-per-task dispatcher would turn into a
 * per-run temp path for the same logical repo. So identity is derived: the
 * PR URL's `org/repo` when a PR exists (most canonical), else the trailing
 * path segment of `manifest.repo` (works for runs that never reached a PR),
 * else `UNRECORDED_REPO`. A run with no PR URL yields a bare name, which
 * `canonicalizeRepos` later joins to the `org/repo` the same repo's PR runs
 * recorded. */
export function deriveRepoIdentity(manifest: Manifest, prUrl: string | undefined): string {
  if (prUrl) {
    const m = /^https?:\/\/[^/]+\/([^/]+\/[^/]+)\/pulls?\/\d+/.exec(prUrl);
    if (m) {
      return m[1]!;
    }
  }
  const dir = manifest.repo?.replace(/[/\\]+$/, "");
  const base = dir ? path.basename(dir) : "";
  return base || UNRECORDED_REPO;
}

const repoName = (repo: string) => repo.slice(repo.lastIndexOf("/") + 1).toLowerCase();

/** Makes one repo one identity across a set of runs. A run with a PR URL knows
 * its `org/repo`; a run without one (no PR yet, pr_failed, a blocked run) only
 * knows the directory name. When exactly one `org/repo` in the set ends in that
 * name, the bare-name run is the same repo and takes it. Two orgs sharing a
 * repo name leave a bare name ambiguous, so it stays as it is rather than
 * guess. Returns new objects; the cached `DerivedRun`s are never mutated. */
export function canonicalizeRepos(derived: DerivedRun[]): DerivedRun[] {
  const orgsByName = new Map<string, Set<string>>();
  for (const d of derived) {
    const repo = d.run.repo;
    if (repo.includes("/")) {
      const names = orgsByName.get(repoName(repo)) ?? new Set<string>();
      names.add(repo);
      orgsByName.set(repoName(repo), names);
    }
  }
  return derived.map((d) => {
    const repo = d.run.repo;
    if (repo.includes("/") || repo === UNRECORDED_REPO) {
      return d;
    }
    const candidates = orgsByName.get(repoName(repo));
    if (candidates?.size !== 1) {
      return d;
    }
    return { ...d, run: { ...d.run, repo: [...candidates][0]! } };
  });
}

function buildArchiveNote(archive: Archive, totalStages: number): string {
  const found = archive?.artifacts_found?.length ?? 0;
  const missing = archive?.missing_artifacts ?? [];
  if (!missing.length) {
    return `This run's own archive.json recorded every stage artifact present (${found} files found).`;
  }
  return (
    `This run's own archive.json recorded that ${missing.length} of the run's stage artifacts were ` +
    `not retained (${missing.slice(0, 6).join(", ")}${missing.length > 6 ? ", …" : ""}), out of ${totalStages} stages that ran.`
  );
}

export function buildRun(runId: string, parsed: ParsedRun): Run {
  const { manifest, stages, archive, reviewLenses, pr, prNumber, pending } = parsed;
  const finishedAt = stages.length && stages.at(-1)?.at ? stages.at(-1)!.at : null;
  return {
    id: runId,
    repo: deriveRepoIdentity(manifest, pr?.url),
    prNumber,
    task: manifest.task ?? "(task not recorded)",
    status: manifest.status ?? "in_progress",
    // A caller-supplied ISO time when the run recorded one; otherwise the
    // run id, which only parses for /shipit's `YYYYMMDD-HHMMSS` ids.
    startedAt: manifest.started_at ?? parseRunIdToIso(runId),
    finishedAt,
    gateCommand: manifest.gate_command ?? "",
    baseSha: manifest.base_sha ?? "",
    pr,
    scores: manifest.scores ?? manifest.judge?.scores ?? null,
    counts: manifest.counts ?? EMPTY_COUNTS,
    hasCounts: manifest.counts != null,
    planSummary: manifest.plan?.summary ?? "",
    prSummary: manifest.plan?.pr_summary ?? "",
    archiveNote: buildArchiveNote(archive, stages.length),
    stages,
    reviewLenses,
    tokensTotal: manifest.tokens_total ?? null,
    pending,
  };
}

export type Verdict = "pass" | "fail";

/** What a judge decided, or null when it has not: it is still running, or left
 * no artifact. Null must never be shown as a failure. */
export function judgeVerdict(judge: { status: string }): Verdict | null {
  return judge.status === "pass" || judge.status === "fail" ? judge.status : null;
}

export interface DerivedRun {
  run: Run;
  stages: Stage[];
  judges: Stage[];
  gates: Stage[];
  mains: Stage[];
  timedCount: number;
  proportional: boolean;
  startMs: number | null;
  durationMs: number | null;
  t0: number | null;
  t1: number | null;
  gapStages: Stage[];
  verifyFail: Stage | undefined;
  finalJudge: Stage | undefined;
  cycleVerdicts: { cycle: number | string; verdict: Verdict | null }[];
}

export function derive(run: Run): DerivedRun {
  const stages = run.stages;
  const judges = stages.filter((s) => s.type === "judge");
  const timed = stages.filter((s) => s.at);
  const t0 = run.startedAt
    ? Date.parse(run.startedAt)
    : timed.length
      ? Date.parse(timed[0]!.at!)
      : null;
  const t1 = run.finishedAt
    ? Date.parse(run.finishedAt)
    : timed.length
      ? Date.parse(timed.at(-1)!.at!)
      : null;
  const gaps = stages.filter((s) => s.detail?.evidenceGap);
  const verifyFail = stages.find((s) => s.type === "verify" && s.status === "fail");
  return {
    run,
    stages,
    judges,
    gates: stages.filter((s) => s.type === "gate"),
    mains: stages.filter((s) => s.type !== "gate"),
    timedCount: timed.length,
    proportional: timed.length >= 3,
    startMs: run.startedAt ? Date.parse(run.startedAt) : null,
    durationMs:
      run.startedAt && run.finishedAt
        ? Date.parse(run.finishedAt) - Date.parse(run.startedAt)
        : null,
    t0,
    t1,
    gapStages: gaps,
    verifyFail,
    finalJudge: judges.at(-1),
    cycleVerdicts: judges.map((j) => ({ cycle: j.cycle ?? 0, verdict: judgeVerdict(j) })),
  };
}

export interface ScoredPair {
  /** The oldest scored run in scope. */
  a: DerivedRun;
  /** The newest scored run in scope. */
  b: DerivedRun;
}

/** The two runs a score comparison is drawn between: the oldest and newest
 * runs that actually have scores. A run in flight, or one that stopped before
 * its judge, has none, and must not stand in as the "newest" and blank the
 * whole comparison. Null when fewer than two runs in scope have scores. */
export function pickScoredPair(runs: DerivedRun[]): ScoredPair | null {
  const scored = runs
    .filter((d) => d.run.scores != null)
    .toSorted((x, y) => (x.t1 || x.t0 || 0) - (y.t1 || y.t0 || 0));
  if (scored.length < 2) {
    return null;
  }
  return { a: scored[0]!, b: scored.at(-1)! };
}

export interface Service {
  repo: string;
  label: string;
  runs: DerivedRun[];
  latest: DerivedRun;
  shipped: number;
  cleanCount: number;
}

export function serviceLabel(repo: string): string {
  if (repo === UNRECORDED_REPO) {
    return "Repo not recorded";
  }
  return repo
    .split(/[-/]/)
    .map((w) => (w ? w.charAt(0).toUpperCase() + w.slice(1) : w))
    .join(" ");
}

/** Groups by repo identity, sorted by most-recent activity - both the service
 * list itself and each service's own run list. No `ILLUSTRATIVE_RUNS`: an
 * empty or single-service fleet just renders as-is. */
export function buildServices(derived: DerivedRun[]): Service[] {
  const map = new Map<string, DerivedRun[]>();
  for (const d of canonicalizeRepos(derived)) {
    const list = map.get(d.run.repo) ?? [];
    list.push(d);
    map.set(d.run.repo, list);
  }
  const list: Service[] = [...map.entries()].map(([repo, runs]) => {
    const sorted = [...runs].toSorted((x, y) => (y.t1 ?? y.t0 ?? 0) - (x.t1 ?? x.t0 ?? 0));
    const cleanCount = sorted.filter((d) =>
      d.judges.every((j) => !(j.detail?.must_fix ?? []).length),
    ).length;
    return {
      repo,
      label: serviceLabel(repo),
      runs: sorted,
      latest: sorted[0]!,
      shipped: sorted.filter((d) => d.run.status === "pr_opened").length,
      cleanCount,
    };
  });
  list.sort((x, y) => (y.latest.t1 ?? y.latest.t0 ?? 0) - (x.latest.t1 ?? x.latest.t0 ?? 0));
  return list;
}

export type LedgerUnit =
  | {
      kind: "cycle";
      cycle: number | string;
      judge: Stage;
      fix?: Stage;
      gate?: Stage;
      prevScores: Record<string, number> | null;
    }
  | { kind: "catch"; verify: Stage; fix?: Stage; gate?: Stage; after?: Stage }
  | { kind: "evidence"; verify: Stage };

/** One unit per judge cycle, plus an out-of-band verify unit - the single
 * source of truth for what the Ledger shows, reused nowhere else. */
export function buildUnits(d: DerivedRun): LedgerUnit[] {
  const run = d.run;
  const units: LedgerUnit[] = [];
  d.judges.forEach((j, i) => {
    const fix = run.stages.find(
      (s) => s.type === "fix" && s.phase === "review-loop" && s.cycle === j.cycle,
    );
    const gate = fix ? run.stages.find((s) => s.type === "gate" && s.target === fix.id) : undefined;
    const prev = i > 0 ? d.judges[i - 1] : null;
    units.push({
      kind: "cycle",
      cycle: j.cycle ?? 0,
      judge: j,
      fix,
      gate,
      prevScores: prev ? (prev.detail?.scores ?? null) : null,
    });
  });
  if (d.verifyFail) {
    const fix = run.stages.find((s) => s.phase === "verify" && s.type === "fix");
    const gate = fix ? run.stages.find((s) => s.type === "gate" && s.target === fix.id) : undefined;
    const after = run.stages.find((s) => s.type === "verify" && s.status === "pass");
    units.push({ kind: "catch", verify: d.verifyFail, fix, gate, after });
  } else {
    const v = run.stages.find((s) => s.type === "verify" && s.status === "pass");
    if (v) {
      units.push({ kind: "evidence", verify: v });
    }
  }
  return units;
}

/** Everything `Registry`'s row/meter rendering actually reads off a run - a
 * deliberately narrow projection of `DerivedRun`. `DerivedRun` carries every
 * stage, every review lens's raw findings, the whole judge rationale text:
 * fine for one run detail page, expensive at fleet scale, because a "use
 * client" component's props cross the RSC serialization boundary in full
 * regardless of how few of them a virtualized list actually renders at once.
 * Measured on a 1500-run fixture: full `DerivedRun[]` serialized to ~5.6MB
 * and the fleet home took ~1.2s; this projection is what actually fixes that,
 * not the DOM windowing alone. */
export interface RegistryRunSummary {
  id: string;
  prNumber: number | null;
  branch: string | undefined;
  task: string;
  status: Run["status"];
  startedAt: string | null;
  startMs: number | null;
  durationMs: number | null;
  tokensTotal: number | null;
  verifyFail: boolean;
  judgeChain: (Verdict | "pending")[];
  mustFix: number;
  deferred: number;
  criteriaProven: number;
  criteriaTotal: number;
  findingsTotal: number;
  stagesCount: number;
  gapStagesCount: number;
  scores: Run["scores"];
}

export interface RegistryService {
  repo: string;
  label: string;
  runs: RegistryRunSummary[];
}

export function toRegistrySummary(d: DerivedRun): RegistryRunSummary {
  const c = d.run.counts;
  return {
    id: d.run.id,
    prNumber: d.run.prNumber,
    branch: d.run.pr?.branch,
    task: d.run.task,
    status: d.run.status,
    startedAt: d.run.startedAt,
    startMs: d.startMs,
    durationMs: d.durationMs,
    tokensTotal: d.run.tokensTotal,
    verifyFail: !!d.verifyFail,
    judgeChain: d.cycleVerdicts.map((cv) => cv.verdict ?? "pending"),
    mustFix: c.must_fix ?? 0,
    deferred: c.deferred ?? 0,
    criteriaProven: c.criteria_proven ?? 0,
    criteriaTotal: c.criteria_total ?? 0,
    findingsTotal: c.findings_total ?? 0,
    stagesCount: d.stages.length,
    gapStagesCount: d.gapStages.length,
    scores: d.run.scores,
  };
}

export function toRegistryServices(services: Service[]): RegistryService[] {
  return services.map((s) => ({
    repo: s.repo,
    label: s.label,
    runs: s.runs.map(toRegistrySummary),
  }));
}

const pad2 = (n: number) => String(n).padStart(2, "0");

export function fmtClock(iso: string | null | undefined): string | null {
  if (!iso) {
    return null;
  }
  const d = new Date(iso);
  return `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}:${pad2(d.getUTCSeconds())}Z`;
}

export function fmtDate(iso: string | null | undefined): string | null {
  if (!iso) {
    return null;
  }
  const d = new Date(iso);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

const MONTH_ABBR = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/** For scanning a list of runs, not investigating one - "Sep 2 · 10:14 PM"
 * (year only when it isn't the current one) instead of the precise
 * `fmtDate`+`fmtClock` pairing the run console uses, where exactness matters
 * more than at-a-glance readability. Always UTC, same as everything else in
 * this app - stated explicitly rather than omitted, since dropping the "Z"
 * for readability must not silently drop the timezone context with it. */
export function fmtHumanDateTime(
  iso: string | null | undefined,
  nowMs: number = Date.now(),
): string | null {
  if (!iso) {
    return null;
  }
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    return null;
  }
  const h24 = d.getUTCHours();
  const h12 = h24 % 12 || 12;
  const ampm = h24 < 12 ? "AM" : "PM";
  const sameYear = d.getUTCFullYear() === new Date(nowMs).getUTCFullYear();
  const datePart = sameYear
    ? `${MONTH_ABBR[d.getUTCMonth()]} ${d.getUTCDate()}`
    : `${MONTH_ABBR[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
  return `${datePart} · ${h12}:${pad2(d.getUTCMinutes())} ${ampm} UTC`;
}

/** "2d ago" / "3h ago" - null once it's more than a week old, so callers fall
 * back to the absolute `fmtHumanDateTime` rather than showing a vague "3w
 * ago" for something that really needs a real date at that distance. */
export function fmtRelative(
  iso: string | null | undefined,
  nowMs: number = Date.now(),
): string | null {
  if (!iso) {
    return null;
  }
  const diff = nowMs - Date.parse(iso);
  if (!Number.isFinite(diff)) {
    return null;
  }
  const abs = Math.abs(diff);
  const suffix = diff >= 0 ? "ago" : "from now";
  const MIN = 60_000,
    HOUR = 3_600_000,
    DAY = 86_400_000,
    WEEK = DAY * 7;
  if (abs < MIN) {
    return "just now";
  }
  if (abs < HOUR) {
    return `${Math.round(abs / MIN)}m ${suffix}`;
  }
  if (abs < DAY) {
    return `${Math.round(abs / HOUR)}h ${suffix}`;
  }
  if (abs < WEEK) {
    return `${Math.round(abs / DAY)}d ${suffix}`;
  }
  return null;
}

/** A score to two places, or null when the run never recorded it - callers
 * render null as "not recorded", never as 0.00. */
export function fmtScore(v: number | null | undefined): string | null {
  return v == null || !Number.isFinite(v) ? null : v.toFixed(2);
}

/** The last two segments of a verify evidence directory (`<run id>/verify`),
 * for a cell too narrow for the full path. Null when none was recorded. */
export function evidenceLabel(dir: string | null | undefined): string | null {
  const parts = (dir ?? "").split("/").filter(Boolean);
  return parts.length ? parts.slice(-2).join("/") : null;
}

/** How a run ended, in the pipeline's own words (`manifest.status`). */
export function outcomeLabel(status: string): string {
  return status === "in_progress" ? "run in progress" : status.replaceAll("_", " ");
}

export function durStr(ms: number | null | undefined): string | null {
  if (ms == null || !Number.isFinite(ms)) {
    return null;
  }
  const s = Math.round(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  if (h) {
    return `${h}h ${pad2(m)}m ${pad2(ss)}s`;
  }
  if (m) {
    return `${m}m ${pad2(ss)}s`;
  }
  return `${s}s`;
}

/** Compact token-count readout - "842" under 1,000, one decimal place with a
 * "k"/"M" suffix above that (trailing ".0" dropped), e.g. "12.4k", "1.2M".
 * Null only for a run that never recorded `tokens_total` at all - never for
 * a genuine 0, which prints as "0" like any other real count. */
export function fmtTokens(n: number | null | undefined): string | null {
  if (n == null || !Number.isFinite(n)) {
    return null;
  }
  const abs = Math.abs(n);
  if (abs < 1000) {
    return String(Math.round(n));
  }
  const [div, suffix] = abs < 1_000_000 ? [1000, "k"] : [1_000_000, "M"];
  return `${(n / div).toFixed(1).replace(/\.0$/, "")}${suffix}`;
}

export function shortDur(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) {
    return "";
  }
  const s = Math.round(ms / 1000);
  if (s < 90) {
    return `+${s}s`;
  }
  const m = Math.floor(s / 60);
  if (m < 60) {
    return `+${m}m`;
  }
  return `+${Math.floor(m / 60)}h${pad2(m % 60)}`;
}

// Stage ids, not types: the parser files these under setup, plan and pr.
const FOLLOWUP_STAGES = new Set(["collect", "triage", "publish"]);

/** A /shipit-followup run addresses PR comments. It has no plan, scores or
 * findings of its own, so run-against-run comparisons must leave it out. */
export function isFollowupRun(run: { stages: { id: string }[] }): boolean {
  return run.stages.some((s) => FOLLOWUP_STAGES.has(s.id));
}

/** A node label for a slot too narrow for the full one: a plain cut, because an
 * ellipsis would take one of the few characters that fit. */
export function narrowLabel(label: string, maxChars: number): string {
  return label.slice(0, Math.max(1, maxChars));
}

/** How a run is named where runs are compared. A run with no PR is named by its
 * start date and time, so that two of them can be told apart. */
export function runLabel(run: { id: string; prNumber: number | null }): string {
  if (run.prNumber != null) {
    return `PR #${run.prNumber}`;
  }
  const m = /^\d{4}(\d{2})(\d{2})-(\d{2})(\d{2})\d{2}$/.exec(run.id);
  return m ? `${m[1]}-${m[2]} ${m[3]}:${m[4]}` : run.id;
}

/** The distinct gate commands across runs. A run still in flight has none. */
export function gateList(commands: string[]): string {
  return [...new Set(commands.filter(Boolean))].join(" / ");
}

export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

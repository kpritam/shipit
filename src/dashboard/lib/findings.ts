import type { Run } from "./derive";
import { reviewLensKey } from "./schema";

/**
 * The finding-fate correlation the design doc calls the hardest and most
 * valuable thing in the trace. A finding has no id: it appears as a raw
 * `review.findings[]` entry, then possibly as a `judge.must_fix[]` entry
 * (linked by `raised_by` naming lenses, never a specific finding), then
 * possibly as a `fix.resolutions[]` entry. `raised_by` + a normalized file
 * match is ground truth for "this became a must-fix"; everything else
 * (deferred/dropped, which carry no file or lens at all) is text-similarity,
 * so every non-must-fix match is reported as *probable*, never certain, per
 * docs/dashboard-prompt.md.
 */

export type FindingFate = "must_fix" | "deferred" | "dropped" | "unmatched";
export type FateConfidence = "certain" | "probable" | null;

export interface CorrelatedFinding {
  lens: string;
  cycle: number | string;
  file?: string;
  line?: number;
  severity: string;
  quote?: string;
  what: string;
  fix?: string;
  fate: FindingFate;
  fateConfidence: FateConfidence;
  fateWhy?: string;
}

function normalizeFile(f: string | undefined): string {
  return (f ?? "").split("/").pop() ?? "";
}

function wordSet(s: string): Set<string> {
  return new Set((s.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((w) => w.length > 2));
}

/** Overlap coefficient, not Jaccard: a short judge summary ("null conditions
 * element rejected with wrong error shape") should still match a longer raw
 * finding quote that contains every one of its words plus more. */
export function similarity(a: string | undefined, b: string | undefined): number {
  const A = wordSet(a ?? "");
  const B = wordSet(b ?? "");
  if (!A.size || !B.size) {
    return 0;
  }
  let intersection = 0;
  for (const w of A) {
    if (B.has(w)) {
      intersection++;
    }
  }
  return intersection / Math.min(A.size, B.size);
}

const SIMILARITY_THRESHOLD = 0.35;

interface Fate {
  fate: FindingFate;
  confidence: FateConfidence;
  why?: string;
}

interface MustFix {
  file?: string;
  why?: string;
  raised_by?: string[];
}

function indexMustFixByLensAndFile(mustFix: MustFix[]): Map<string, MustFix> {
  const index = new Map<string, MustFix>();
  for (const m of mustFix) {
    const file = normalizeFile(m.file);
    for (const lens of m.raised_by ?? []) {
      const key = `${lens}::${file}`;
      if (!index.has(key)) {
        index.set(key, m);
      }
    }
  }
  return index;
}

function resolveFate(
  finding: { file?: string; what?: string },
  lens: string | undefined,
  mustFixIndex: Map<string, MustFix>,
  deferred: { what?: string; why?: string }[],
  dropped: { what?: string; why?: string }[],
): Fate {
  const mustFixMatch = mustFixIndex.get(`${lens ?? ""}::${normalizeFile(finding.file)}`);
  if (mustFixMatch) {
    return { fate: "must_fix", confidence: "certain", why: mustFixMatch.why };
  }

  const deferredMatch = deferred.find(
    (d) => similarity(d.what, finding.what) >= SIMILARITY_THRESHOLD,
  );
  if (deferredMatch) {
    return { fate: "deferred", confidence: "probable", why: deferredMatch.why };
  }

  const droppedMatch = dropped.find(
    (d) => similarity(d.what, finding.what) >= SIMILARITY_THRESHOLD,
  );
  if (droppedMatch) {
    return { fate: "dropped", confidence: "probable", why: droppedMatch.why };
  }

  return { fate: "unmatched", confidence: null };
}

export function correlateFindings(run: Run): CorrelatedFinding[] {
  const out: CorrelatedFinding[] = [];

  for (const stage of run.stages) {
    if (stage.type !== "judge") {
      continue;
    }
    const cycle = stage.cycle ?? 0;
    const lensReviews = run.reviewLenses[reviewLensKey(cycle)] ?? [];
    const mustFix: MustFix[] = stage.detail?.must_fix ?? [];
    const deferred: { what?: string; why?: string }[] = stage.detail?.deferred ?? [];
    const dropped: { what?: string; why?: string }[] = stage.detail?.dropped ?? [];
    const mustFixIndex = indexMustFixByLensAndFile(mustFix);

    for (const review of lensReviews) {
      for (const finding of review.findings ?? []) {
        const { fate, confidence, why } = resolveFate(
          finding,
          review.lens,
          mustFixIndex,
          deferred,
          dropped,
        );

        out.push({
          lens: review.lens ?? "unknown",
          cycle,
          file: finding.file,
          line: finding.line,
          severity: finding.severity ?? "unknown",
          quote: finding.quote,
          what: finding.what ?? "",
          fix: finding.fix,
          fate,
          fateConfidence: confidence,
          fateWhy: why,
        });
      }
    }
  }
  return out;
}

export interface CriterionRow {
  criterion: string;
  verdict: "proven" | "refuted" | "unproven" | "not_verified";
  evidenceFile?: string;
  observed?: string;
  linkedFindings: CorrelatedFinding[];
}

/** One row per acceptance criterion: its verify verdict + evidence, plus any
 * must_fix/deferred entries the correlation heuristic links to it by text
 * similarity - the design doc's `/runs/[runId]/traceability` spec, reusing
 * the same correlation engine `correlateFindings` builds rather than a
 * second one. */
export function buildTraceability(run: Run): CriterionRow[] {
  const planStage = run.stages.find((s) => s.type === "plan");
  const criteria: string[] = planStage?.detail?.acceptance_criteria ?? [];
  const verifyStages = run.stages.filter((s) => s.type === "verify");
  const lastVerify = verifyStages.at(-1);
  const verdicts: {
    criterion?: string;
    verdict?: string;
    evidence_file?: string;
    observed?: string;
  }[] = lastVerify?.detail?.verdicts ?? [];
  const findings = correlateFindings(run);

  return criteria.map((criterion) => {
    const exact = verdicts.find((v) => v.criterion === criterion);
    const fuzzy = exact ?? verdicts.find((v) => similarity(v.criterion, criterion) >= 0.5);
    const linked = findings.filter(
      (f) =>
        (f.fate === "must_fix" || f.fate === "deferred") &&
        similarity(f.what, criterion) >= SIMILARITY_THRESHOLD,
    );
    const verdict = fuzzy?.verdict;
    return {
      criterion,
      verdict:
        verdict === "proven" || verdict === "refuted" || verdict === "unproven"
          ? verdict
          : "not_verified",
      evidenceFile: fuzzy?.evidence_file,
      observed: fuzzy?.observed,
      linkedFindings: linked,
    };
  });
}

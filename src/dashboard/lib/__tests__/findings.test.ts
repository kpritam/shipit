import { describe, expect, it } from "vitest";
import { buildTraceability, correlateFindings, similarity } from "../findings";
import type { Run } from "../derive";
import type { Stage } from "../schema";

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "20260101-000000",
    repo: "some-repo",
    prNumber: 1,
    task: "task",
    status: "pr_opened",
    startedAt: null,
    finishedAt: null,
    gateCommand: "just check",
    baseSha: "abc",
    pr: null,
    scores: null,
    hasCounts: true,
    counts: {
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
    },
    planSummary: "",
    prSummary: "",
    archiveNote: "",
    stages: [],
    reviewLenses: {},
    tokensTotal: null,
    pending: [],
    ...overrides,
  };
}

const judgeStage: Stage = {
  id: "judge-c0",
  phase: "review-loop",
  type: "judge",
  label: "Judge — cycle 0",
  status: "fail",
  at: null,
  cycle: 0,
  summary: "",
  detail: {
    must_fix: [
      {
        file: "Foo.java",
        change: "add a null check",
        why: "npe on empty input",
        raised_by: ["correctness"],
      },
    ],
    deferred: [{ what: "the retry logic could use backoff", why: "not worth blocking on" }],
    dropped: [{ what: "the logging format is inconsistent", why: "cosmetic only" }],
  },
};

describe("similarity", () => {
  it("scores identical text as a full match", () => {
    expect(similarity("null check on empty input", "null check on empty input")).toBe(1);
  });
  it("scores unrelated text as zero", () => {
    expect(similarity("null check on empty input", "totally different concern")).toBe(0);
  });
  it("scores a short summary that is a subset of a longer quote highly (overlap coefficient)", () => {
    expect(
      similarity(
        "retry logic backoff",
        "the retry logic could really use some exponential backoff here",
      ),
    ).toBeGreaterThanOrEqual(0.99);
  });
});

describe("correlateFindings", () => {
  it("marks a finding as a certain must_fix match via raised_by + normalized file", () => {
    const run = makeRun({
      stages: [judgeStage],
      reviewLenses: {
        judge_c0: [
          {
            lens: "correctness",
            findings: [
              {
                file: "src/main/Foo.java",
                severity: "blocker",
                what: "add a null check",
                quote: "x",
                fix: "y",
              },
            ],
          },
        ],
      },
    });
    const [f] = correlateFindings(run);
    expect(f!.fate).toBe("must_fix");
    expect(f!.fateConfidence).toBe("certain");
    expect(f!.fateWhy).toBe("npe on empty input");
  });

  it("marks a text-similar finding as a probable deferred match", () => {
    const run = makeRun({
      stages: [judgeStage],
      reviewLenses: {
        judge_c0: [
          {
            lens: "standards",
            findings: [
              {
                file: "src/main/Bar.java",
                severity: "minor",
                what: "retry logic could use backoff",
                quote: "x",
                fix: "y",
              },
            ],
          },
        ],
      },
    });
    const [f] = correlateFindings(run);
    expect(f!.fate).toBe("deferred");
    expect(f!.fateConfidence).toBe("probable");
  });

  it("marks a finding nothing accounts for as unmatched, never silently dropped", () => {
    const run = makeRun({
      stages: [judgeStage],
      reviewLenses: {
        judge_c0: [
          {
            lens: "security",
            findings: [
              {
                file: "src/main/Baz.java",
                severity: "unknown",
                what: "completely unrelated concern",
                quote: "x",
                fix: "y",
              },
            ],
          },
        ],
      },
    });
    const [f] = correlateFindings(run);
    expect(f!.fate).toBe("unmatched");
    expect(f!.fateConfidence).toBeNull();
  });
});

describe("buildTraceability", () => {
  it("joins a verify verdict to its acceptance criterion by exact text match", () => {
    const planStage: Stage = {
      id: "plan",
      phase: "kickoff",
      type: "plan",
      label: "Plan",
      status: "pass",
      at: null,
      summary: "",
      detail: { acceptance_criteria: ["POST returns 201 with Location header"] },
    };
    const verifyStage: Stage = {
      id: "verify-a1",
      phase: "verify",
      type: "verify",
      label: "Verify — attempt 1",
      status: "pass",
      at: null,
      summary: "",
      detail: {
        verdicts: [
          {
            criterion: "POST returns 201 with Location header",
            verdict: "proven",
            observed: "curl -si POST -> 201",
          },
        ],
      },
    };
    const run = makeRun({ stages: [planStage, verifyStage] });
    const rows = buildTraceability(run);
    expect(rows).toEqual([
      {
        criterion: "POST returns 201 with Location header",
        verdict: "proven",
        evidenceFile: undefined,
        observed: "curl -si POST -> 201",
        linkedFindings: [],
      },
    ]);
  });

  it("marks a criterion with no matching verdict as not_verified instead of guessing", () => {
    const planStage: Stage = {
      id: "plan",
      phase: "kickoff",
      type: "plan",
      label: "Plan",
      status: "pass",
      at: null,
      summary: "",
      detail: { acceptance_criteria: ["an untested criterion"] },
    };
    const run = makeRun({ stages: [planStage] });
    const [row] = buildTraceability(run);
    expect(row!.verdict).toBe("not_verified");
  });
});

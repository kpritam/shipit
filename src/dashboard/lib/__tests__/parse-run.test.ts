import { describe, expect, it } from "vitest";
import { parseRun } from "../parse-run";
import type { RawRunInputs } from "../parse-run";

function timelineLine(stage: string, at: string) {
  return JSON.stringify({ stage, at });
}

const COMPLETE_MANIFEST = {
  status: "pr_opened",
  run_id: "20260101-000000",
  task: "do the thing",
  repo: "/path/to/some-repo",
  base_sha: "abc123",
  gate_command: "just check",
  stages: [
    "setup",
    "plan",
    "implement-t1-a1",
    "gate:implement-t1-a1",
    "deslop",
    "gate:post-deslop",
    "judge:c0",
    "verify-a1",
    "pr",
  ],
  counts: {
    must_fix: 0,
    deferred: 1,
    dropped: 0,
    fix_cycles: 0,
    lenses_run: ["standards", "criteria"],
  },
  plan: { tasks: [{ id: "t1", title: "Task one" }] },
  pr: {
    pr_url: "https://github.com/org/some-repo/pull/5",
    branch: "feat/x",
    base: "main",
    commit_sha: "deadbeefcafe",
  },
};

const COMPLETE_TIMELINE = [
  timelineLine("setup", "2026-01-01T00:00:00Z"),
  timelineLine("plan", "2026-01-01T00:05:00Z"),
  timelineLine("implement-t1-a1", "2026-01-01T00:20:00Z"),
  timelineLine("gate:implement-t1-a1", "2026-01-01T00:20:30Z"),
  timelineLine("deslop", "2026-01-01T00:25:00Z"),
  timelineLine("gate:post-deslop", "2026-01-01T00:25:30Z"),
  timelineLine("judge:c0", "2026-01-01T00:40:00Z"),
  timelineLine("verify-a1", "2026-01-01T00:50:00Z"),
  timelineLine("pr", "2026-01-01T00:51:00Z"),
].join("\n");

const ARTIFACTS: Record<string, unknown> = {
  "00-setup.json": { run_dir_ready: true, baseline_passed: true, size: "standard" },
  "02-plan.json": {
    summary: "the plan",
    acceptance_criteria: ["criterion A"],
    tasks: [{ id: "t1", title: "Task one" }],
  },
  "03-implement.t1.a1.json": {
    status: "success",
    changed_files: ["Foo.java"],
    diff_summary: "added Foo",
  },
  "gates/01-implement-t1-a1.json": { passed: true, command: "just check", failures: [] },
  "04-deslop.json": { removed: [{ file: "Foo.java", what: "dead code" }], net_lines_delta: -3 },
  "gates/02-post-deslop.json": { passed: true, command: "just check", failures: [] },
  "06-judge.c0.json": {
    pass: true,
    scores: {
      criteria_met: 0.9,
      correctness: 0.9,
      fits_codebase: 0.9,
      simplicity: 0.9,
      test_value: 0.9,
    },
    must_fix: [],
    deferred: [{ what: "a nice-to-have", why: "not worth blocking" }],
    dropped: [],
    recheck_lenses: [],
    rationale: "clean pass",
  },
  "08-verify.a1.json": {
    passed: true,
    doctor_ok: true,
    verdicts: [{ criterion: "criterion A", verdict: "proven", observed: "confirmed via curl" }],
    evidence_dir: "verify/",
  },
  "09-pr.json": {
    pr_url: "https://github.com/org/some-repo/pull/5",
    branch: "feat/x",
    base: "main",
    commit_sha: "deadbeefcafe",
  },
  "05-review.c0.standards.json": {
    lens: "standards",
    findings: [{ file: "Foo.java", severity: "minor", what: "naming", quote: "x", fix: "y" }],
  },
};

function makeInput(overrides: Partial<RawRunInputs> = {}): RawRunInputs {
  return {
    manifestRaw: COMPLETE_MANIFEST,
    timelineRaw: COMPLETE_TIMELINE,
    archiveRaw: {
      manifest_path: "manifest.json",
      artifacts_found: Object.keys(ARTIFACTS),
      missing_artifacts: [],
    },
    gateFiles: [
      {
        label: "implement-t1-a1",
        jsonRelPath: "gates/01-implement-t1-a1.json",
        logRelPath: "gates/01-implement-t1-a1.log",
      },
      {
        label: "post-deslop",
        jsonRelPath: "gates/02-post-deslop.json",
        logRelPath: "gates/02-post-deslop.log",
      },
    ],
    readArtifact: async (relPath: string) => ARTIFACTS[relPath],
    ...overrides,
  };
}

describe("parseRun - complete run", () => {
  it("reconstructs the full stage list with real timestamps and correct types", async () => {
    const parsed = await parseRun(makeInput());
    const ids = parsed.stages.map((s) => s.id);
    expect(ids).toEqual([
      "setup",
      "plan",
      "implement-t1-a1",
      "gate-implement-t1-a1",
      "deslop",
      "gate-post-deslop",
      "judge-c0",
      "verify-a1",
      "pr",
    ]);

    const setup = parsed.stages.find((s) => s.id === "setup")!;
    expect(setup.status).toBe("pass");
    expect(setup.at).toBe("2026-01-01T00:00:00Z");

    const implement = parsed.stages.find((s) => s.id === "implement-t1-a1")!;
    expect(implement.label).toContain("Task one");
    expect(implement.detail.changed_files).toEqual(["Foo.java"]);

    const gate = parsed.stages.find((s) => s.id === "gate-implement-t1-a1")!;
    expect(gate.target).toBe("implement-t1-a1");
    expect(gate.status).toBe("pass");

    const gatePostDeslop = parsed.stages.find((s) => s.id === "gate-post-deslop")!;
    expect(gatePostDeslop.target).toBe("deslop");

    const judge = parsed.stages.find((s) => s.id === "judge-c0")!;
    // bridged fields the ported UI reads, not present on the real schema
    expect(judge.detail.deferred_count).toBe(1);
    expect(judge.detail.dropped_count).toBe(0);
    expect(judge.detail.deferred_examples).toEqual(["a nice-to-have — not worth blocking"]);

    const verify = parsed.stages.find((s) => s.id === "verify-a1")!;
    expect(verify.detail.criteria_total).toBe(1);
    expect(verify.detail.criteria_proven).toBe(1);
    expect(verify.detail.sample_verdicts).toEqual([
      { criterion: "criterion A", observed: "confirmed via curl" },
    ]);

    // regression: "standards" appears both in the hardcoded lens list and in
    // manifest.counts.lenses_run - must be read (and pushed) exactly once.
    expect(parsed.reviewLenses["judge_c0"]).toHaveLength(1);
    expect(parsed.reviewLenses["judge_c0"]![0]!.lens).toBe("standards");

    expect(parsed.pr).toEqual({
      url: "https://github.com/org/some-repo/pull/5",
      branch: "feat/x",
      base: "main",
      commitSha: "deadbeefcafe",
      title: "",
    });
    expect(parsed.prNumber).toBe(5);
  });
});

describe("parseRun - be paranoid about the data", () => {
  it("returns partial data instead of throwing when timeline.jsonl and a stage artifact are both missing", async () => {
    const input = makeInput({
      timelineRaw: undefined,
      readArtifact: async (p) => (p === "02-plan.json" ? undefined : ARTIFACTS[p]),
    });
    const parsed = await parseRun(input);
    const plan = parsed.stages.find((s) => s.id === "plan")!;
    expect(plan.detail.evidenceGap).toBe(true);
    expect(plan.at).toBeNull();
    // every other stage still parses; nothing throws for the whole run
    expect(parsed.stages.length).toBe(9);
  });

  it("degrades a truncated manifest.json (no stages, no timeline to fall back to) to an empty stage list", async () => {
    const parsed = await parseRun(
      makeInput({ manifestRaw: { not: "a real manifest" }, timelineRaw: undefined }),
    );
    expect(parsed.stages).toEqual([]);
    expect(parsed.manifest.status).toBeUndefined();
  });

  it("still falls back to the timeline's stage order when manifest.stages is absent but manifest.json exists", async () => {
    // A manifest missing its own `stages` field (truncated write) but a timeline
    // that recorded everything - the same "in progress" fallback correctly
    // reconstructs the run from what did get written, rather than giving up.
    const parsed = await parseRun(makeInput({ manifestRaw: { not: "a real manifest" } }));
    expect(parsed.stages.map((s) => s.id)).toEqual([
      "setup",
      "plan",
      "implement-t1-a1",
      "gate-implement-t1-a1",
      "deslop",
      "gate-post-deslop",
      "judge-c0",
      "verify-a1",
      "pr",
    ]);
  });

  it("degrades a malformed (non-object) artifact to an evidence gap in place", async () => {
    const parsed = await parseRun(
      makeInput({
        readArtifact: async (p) => (p === "00-setup.json" ? "not an object" : ARTIFACTS[p]),
      }),
    );
    const setup = parsed.stages.find((s) => s.id === "setup")!;
    expect(setup.detail.evidenceGap).toBe(true);
    expect(setup.status).toBe("info");
  });

  it("returns an empty run for a completely empty directory", async () => {
    const parsed = await parseRun({
      manifestRaw: undefined,
      timelineRaw: undefined,
      archiveRaw: undefined,
      gateFiles: [],
      readArtifact: async () => {},
    });
    expect(parsed.stages).toEqual([]);
    expect(parsed.pr).toBeNull();
    expect(parsed.prNumber).toBeNull();
  });

  it("falls back to timeline.jsonl's own stage names for a run still in progress (no manifest.json yet)", async () => {
    const parsed = await parseRun({
      manifestRaw: undefined,
      timelineRaw: [
        timelineLine("setup", "2026-01-01T00:00:00Z"),
        timelineLine("plan", "2026-01-01T00:05:00Z"),
      ].join("\n"),
      archiveRaw: undefined,
      gateFiles: [],
      readArtifact: async (p) => ARTIFACTS[p],
    });
    expect(parsed.stages.map((s) => s.id)).toEqual(["setup", "plan"]);
    expect(parsed.stages[0]!.at).toBe("2026-01-01T00:00:00Z");
  });
});

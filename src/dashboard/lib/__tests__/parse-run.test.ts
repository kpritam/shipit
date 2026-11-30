import { describe, expect, it } from "vitest";
import { bridgeManifestPr, parseRun } from "../parse-run";
import { ManifestSchema, NodeFactSchema, reviewLensKey } from "../schema";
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

describe("parseRun - fields added with the plugin release", () => {
  it("keeps every status finish() can write instead of reading it as in progress", async () => {
    for (const status of ["stopped_early", "needs_review", "crashed", "pr_failed", "addressed"]) {
      const parsed = await parseRun(makeInput({ manifestRaw: { ...COMPLETE_MANIFEST, status } }));
      expect(parsed.manifest.status).toBe(status);
      expect(parsed.pending).toEqual([]);
    }
  });

  it("degrades an unknown status to undefined rather than throwing", async () => {
    const parsed = await parseRun(
      makeInput({ manifestRaw: { ...COMPLETE_MANIFEST, status: "some_future_status" } }),
    );
    expect(parsed.manifest.status).toBeUndefined();
  });

  it("parses the new manifest fields and leaves them undefined on an old manifest", async () => {
    const parsed = await parseRun(
      makeInput({
        manifestRaw: {
          ...COMPLETE_MANIFEST,
          started_at: "2026-01-01T00:00:00Z",
          strong_model: "opus",
          budget_total: 2_000_000,
          counts: { ...COMPLETE_MANIFEST.counts, gate_runs: 2, gates_failed: 1 },
          stage_records: [
            { stage: "setup", type: "setup", model: "haiku", effort: "low", agent_type: null },
            { stage: "gate-implement-t1-a1", type: "gate", model: "haiku", ok: false },
            { stage: "review-criteria-cverify-a1", cycle: "verify-a1" },
            "not a record",
          ],
        },
      }),
    );
    const m = parsed.manifest;
    expect(m.started_at).toBe("2026-01-01T00:00:00Z");
    expect(m.budget_total).toBe(2_000_000);
    expect(m.counts?.gates_failed).toBe(1);
    expect(m.stage_records?.[0]).toMatchObject({ stage: "setup", model: "haiku" });
    expect(m.stage_records?.[0]?.agent_type).toBeUndefined();
    expect(m.stage_records?.[1]?.ok).toBe(false);
    expect(m.stage_records?.[2]?.cycle).toBe("verify-a1");
    expect(m.stage_records?.[3]).toEqual({});

    const old = await parseRun(makeInput());
    expect(old.manifest.started_at).toBeUndefined();
    expect(old.manifest.stage_records).toBeUndefined();
    expect(old.manifest.counts?.gate_runs).toBeUndefined();
  });

  it("reads timestamps from the richer timeline lines newer runs write", async () => {
    const rich = [
      JSON.stringify({
        stage: "setup",
        event: "completed",
        artifact: "00-setup.json",
        type: "setup",
        model: "haiku",
        effort: "low",
        at: "2026-01-01T00:00:00Z",
      }),
      JSON.stringify({
        stage: "gate-implement-t1-a1",
        event: "completed",
        artifact: "gates/01-implement-t1-a1.json",
        type: "gate",
        ok: true,
        at: "2026-01-01T00:20:30Z",
      }),
    ].join("\n");
    const parsed = await parseRun(makeInput({ timelineRaw: rich }));
    expect(parsed.stages.find((s) => s.id === "setup")!.at).toBe("2026-01-01T00:00:00Z");
    expect(parsed.stages.find((s) => s.id === "gate-implement-t1-a1")!.at).toBe(
      "2026-01-01T00:20:30Z",
    );
  });
});

describe("string cycles and numeric manifest.pr", () => {
  it("accepts a string cycle on a node fact and still accepts a number", () => {
    expect(NodeFactSchema.parse({ id: "r", cycle: "verify-a1" }).cycle).toBe("verify-a1");
    expect(NodeFactSchema.parse({ id: "r", cycle: 2 }).cycle).toBe(2);
    expect(NodeFactSchema.parse({ id: "r", cycle: { no: 1 } }).cycle).toBeUndefined();
  });

  it("keys lens reviews by judge cycle or by verify delta", () => {
    expect(reviewLensKey(0)).toBe("judge_c0");
    expect(reviewLensKey(undefined)).toBe("judge_c0");
    expect(reviewLensKey("verify-a1")).toBe("review_cverify-a1");
  });

  it("parses a bare PR number from a follow-up manifest and the object from a /shipit one", () => {
    expect(ManifestSchema.parse({ status: "addressed", pr: 93 }).pr).toBe(93);
    expect(ManifestSchema.parse({ pr: { pr_url: "https://github.com/o/r/pull/5" } }).pr).toEqual({
      pr_url: "https://github.com/o/r/pull/5",
    });
  });

  it("bridges a number to prNumber with no link, and the object as before", () => {
    const num = bridgeManifestPr(ManifestSchema.parse({ pr: 93, branch: "feat/x" }));
    expect(num.prNumber).toBe(93);
    expect(num.pr).toMatchObject({ url: "", branch: "feat/x" });
    const obj = bridgeManifestPr(
      ManifestSchema.parse({ pr: { pr_url: "https://github.com/o/r/pull/5", branch: "b" } }),
    );
    expect(obj.prNumber).toBe(5);
    expect(obj.pr?.url).toBe("https://github.com/o/r/pull/5");
    expect(bridgeManifestPr(ManifestSchema.parse({}))).toEqual({ pr: null, prNumber: null });
  });

  it("files a verify-catch delta review under its own key", async () => {
    const nodes = [
      {
        id: "review-criteria-cverify-a1",
        artifactPath: "r.json",
        type: "review",
        cycle: "verify-a1",
      },
    ]
      .map((n) => JSON.stringify(n))
      .join("\n");
    const run = await parseRun({
      manifestRaw: {},
      timelineRaw: "",
      nodesRaw: nodes,
      archiveRaw: null,
      gateFiles: [],
      readArtifact: async () => ({ lens: "criteria", findings: [] }),
    });
    expect(run.stages[0]!.cycle).toBe("verify-a1");
    expect(run.reviewLenses["review_cverify-a1"]).toHaveLength(1);
  });

  it("reads a follow-up run's number-only pr through parseRun", async () => {
    const run = await parseRun({
      manifestRaw: { status: "nothing_to_do", pr: 7, repo: "/w/svc" },
      timelineRaw: "",
      archiveRaw: undefined,
      gateFiles: [],
      readArtifact: async () => null,
    });
    expect(run.prNumber).toBe(7);
  });
});

describe("a stage that has only started", () => {
  it("labels a running review like a finished one, by its lens", async () => {
    const { stages } = await parseRun({
      manifestRaw: undefined,
      timelineRaw: undefined,
      nodesRaw: [
        { id: "setup", type: "setup", artifactPath: "00-setup.json" },
        { id: "review-criteria-c0", event: "started" },
      ]
        .map((n) => JSON.stringify(n))
        .join("\n"),
      archiveRaw: undefined,
      gateFiles: [],
      readArtifact: async () => null,
    });
    expect(stages.at(-1)!.label).toBe("Review — criteria");
  });
});

describe("other stages that have only started", () => {
  const running = async (id: string) => {
    const { stages } = await parseRun({
      manifestRaw: undefined,
      timelineRaw: undefined,
      nodesRaw: [
        { id: "setup", type: "setup", artifactPath: "00-setup.json" },
        { id, event: "started" },
      ]
        .map((n) => JSON.stringify(n))
        .join("\n"),
      archiveRaw: undefined,
      gateFiles: [],
      readArtifact: async () => null,
    });
    return stages.at(-1)!;
  };

  it("gives a running judge its cycle and a finished judge's label", async () => {
    expect(await running("judge-c1")).toMatchObject({ cycle: 1, label: "Judge — cycle 1" });
  });

  it("reads cycle and attempt for running fix and verify stages", async () => {
    expect(await running("fix-c0-a1")).toMatchObject({
      cycle: 0,
      attempt: "a1",
      label: "Fix — cycle 0",
      phase: "review-loop",
    });
    expect(await running("fix-verify-a1-a1")).toMatchObject({
      label: "Fix — verify catch",
      phase: "verify",
    });
    expect(await running("verify-a2")).toMatchObject({
      attempt: "a2",
      label: "Verify — attempt 2",
    });
  });

  it("names running implement and locate stages like finished ones", async () => {
    expect(await running("implement-t2-a1")).toMatchObject({ label: "Implement — t2" });
    expect(await running("locate-tests")).toMatchObject({ label: "Locate — tests" });
  });
});

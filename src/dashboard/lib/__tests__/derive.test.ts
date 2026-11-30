import { describe, expect, it } from "vitest";
import {
  UNRECORDED_REPO,
  buildRun,
  buildServices,
  canonicalizeRepos,
  derive,
  deriveRepoIdentity,
  evidenceLabel,
  fmtScore,
  fmtTokens,
  isFollowupRun,
  judgeVerdict,
  toRegistrySummary,
  narrowLabel,
  runLabel,
  gateList,
  outcomeLabel,
  parseRunIdToIso,
  pickScoredPair,
  serviceLabel,
} from "../derive";
import type { ParsedRun } from "../parse-run";
import type { Manifest } from "../schema";

describe("parseRunIdToIso", () => {
  it("parses the YYYYMMDD-HHMMSS run id into UTC ISO 8601", () => {
    expect(parseRunIdToIso("20260902-220030")).toBe("2026-09-02T22:00:30Z");
  });

  it("returns null for a malformed run id rather than throwing", () => {
    expect(parseRunIdToIso("not-a-run-id")).toBeNull();
  });
});

describe("deriveRepoIdentity", () => {
  it("prefers the org/repo parsed from the PR URL when a PR exists", () => {
    const manifest = { repo: "/Users/dev/worktrees/some-throwaway-path" } as Manifest;
    expect(deriveRepoIdentity(manifest, "https://github.com/acme/some-service/pull/9")).toBe(
      "acme/some-service",
    );
  });

  it("falls back to the trailing path segment of manifest.repo when there is no PR yet", () => {
    const manifest = { repo: "/Users/dev/work/some-service" } as Manifest;
    expect(deriveRepoIdentity(manifest, undefined)).toBe("some-service");
  });

  it("falls back to an explicit not-recorded marker when manifest.repo itself is missing", () => {
    const manifest = {} as Manifest;
    expect(deriveRepoIdentity(manifest, undefined)).toBe(UNRECORDED_REPO);
  });

  it("ignores a trailing slash on manifest.repo", () => {
    expect(deriveRepoIdentity({ repo: "/work/some-service/" } as Manifest, undefined)).toBe(
      "some-service",
    );
  });
});

function runOf(
  id: string,
  manifest: Manifest,
  opts: { prUrl?: string; at?: string } = {},
): ReturnType<typeof derive> {
  const run = buildRun(id, {
    manifest: { ...manifest, started_at: opts.at ?? "2026-01-01T00:00:00Z" },
    stages: [],
    archive: undefined,
    reviewLenses: {},
    pr: opts.prUrl ? { url: opts.prUrl, branch: "", base: "", commitSha: "", title: "" } : null,
    prNumber: null,
    pending: [],
  } as ParsedRun);
  return derive(run);
}

const SCORES = {
  criteria_met: 1,
  correctness: 1,
  fits_codebase: 1,
  simplicity: 1,
  test_value: 1,
};

describe("canonicalizeRepos", () => {
  const withPr = runOf("a", { repo: "/x/payments-api" } as Manifest, {
    prUrl: "https://github.com/acme/payments-api/pull/3",
  });
  const noPr = runOf("b", { repo: "/home/dev/payments-api" } as Manifest);
  const inFlight = runOf("c", {} as Manifest);

  it("joins a run with no PR to the org/repo its sibling PR runs recorded", () => {
    const [a, b] = canonicalizeRepos([withPr, noPr]);
    expect(a!.run.repo).toBe("acme/payments-api");
    expect(b!.run.repo).toBe("acme/payments-api");
  });

  it("keeps a run that identifies nothing in its own not-recorded group", () => {
    const out = canonicalizeRepos([withPr, inFlight]);
    expect(out[1]!.run.repo).toBe(UNRECORDED_REPO);
    expect(
      buildServices([withPr, noPr, inFlight])
        .map((s) => s.repo)
        .toSorted(),
    ).toEqual(["acme/payments-api", UNRECORDED_REPO]);
  });

  it("does not guess when two orgs share the repo name", () => {
    const other = runOf("d", { repo: "/y/payments-api" } as Manifest, {
      prUrl: "https://github.com/other/payments-api/pull/9",
    });
    const out = canonicalizeRepos([withPr, other, noPr]);
    expect(out[2]!.run.repo).toBe("payments-api");
  });

  it("does not mutate its input", () => {
    canonicalizeRepos([withPr, noPr]);
    expect(noPr.run.repo).toBe("payments-api");
  });

  it("labels the not-recorded group plainly", () => {
    expect(serviceLabel(UNRECORDED_REPO)).toBe("Repo not recorded");
    expect(serviceLabel("acme/payments-api")).toBe("Acme Payments Api");
  });
});

describe("pickScoredPair", () => {
  const scored = (id: string, at: string) =>
    runOf(id, { scores: SCORES, status: "pr_opened", repo: "/r" } as Manifest, { at });
  const inFlight = (id: string, at: string) => runOf(id, { repo: "/r" } as Manifest, { at });

  it("compares the oldest and newest runs that have scores, not the newest run", () => {
    const pair = pickScoredPair([
      scored("old", "2026-01-01T00:00:00Z"),
      scored("mid", "2026-01-02T00:00:00Z"),
      scored("new", "2026-01-03T00:00:00Z"),
      inFlight("live", "2026-01-04T00:00:00Z"),
    ]);
    expect(pair?.a.run.id).toBe("old");
    expect(pair?.b.run.id).toBe("new");
  });

  it("is null when fewer than two runs have scores", () => {
    expect(pickScoredPair([scored("one", "2026-01-01T00:00:00Z")])).toBeNull();
    expect(pickScoredPair([inFlight("x", "2026-01-01T00:00:00Z")])).toBeNull();
  });
});

describe("fmtScore", () => {
  it("is null, never 0.00, when a score was not recorded", () => {
    expect(fmtScore(undefined)).toBeNull();
    expect(fmtScore(null)).toBeNull();
    expect(fmtScore(Number.NaN)).toBeNull();
  });
  it("prints a real zero", () => {
    expect(fmtScore(0)).toBe("0.00");
    expect(fmtScore(0.944)).toBe("0.94");
  });
});

describe("ledger labels", () => {
  it("shortens an evidence directory and reports none as null", () => {
    expect(evidenceLabel("/home/dev/.shipit/runs/2026-x/verify/")).toBe("2026-x/verify");
    expect(evidenceLabel("")).toBeNull();
    expect(evidenceLabel(undefined)).toBeNull();
  });
  it("words the run outcome from its status", () => {
    expect(outcomeLabel("pr_opened")).toBe("pr opened");
    expect(outcomeLabel("in_progress")).toBe("run in progress");
  });
});

describe("fmtTokens", () => {
  it("returns null for a run that never recorded tokens_total, distinct from a real zero", () => {
    expect(fmtTokens(null)).toBeNull();
    expect(fmtTokens(undefined)).toBeNull();
    expect(fmtTokens(0)).toBe("0");
  });

  it("prints a raw integer under 1,000", () => {
    expect(fmtTokens(842)).toBe("842");
  });

  it("prints one decimal place with a k suffix from 1,000 up, dropping a trailing .0", () => {
    expect(fmtTokens(12_400)).toBe("12.4k");
    expect(fmtTokens(5000)).toBe("5k");
  });

  it("prints one decimal place with an M suffix from 1,000,000 up", () => {
    expect(fmtTokens(1_234_567)).toBe("1.2M");
  });
});

describe("buildRun start time", () => {
  const parsed = (manifest: Manifest): ParsedRun => ({
    manifest,
    stages: [],
    archive: undefined,
    reviewLenses: {},
    pr: null,
    prNumber: null,
    pending: [],
  });

  it("prefers the manifest's own started_at over the run id", () => {
    const run = buildRun("20260902-220030", parsed({ started_at: "2026-09-02T20:00:30Z" }));
    expect(run.startedAt).toBe("2026-09-02T20:00:30Z");
  });

  it("falls back to the run id on an older manifest", () => {
    expect(buildRun("20260902-220030", parsed({})).startedAt).toBe("2026-09-02T22:00:30Z");
  });

  it("has a start time for a follow-up run whose id is not a timestamp", () => {
    const run = buildRun("pr-42-20260902-220030", parsed({ started_at: "2026-09-02T22:00:30Z" }));
    expect(run.startedAt).toBe("2026-09-02T22:00:30Z");
  });
});

describe("isFollowupRun", () => {
  const withStages = (ids: string[]) => ({ stages: ids.map((id) => ({ id })) });

  it("recognises a /shipit-followup run by the stage ids only it writes", () => {
    expect(isFollowupRun(withStages(["collect"]))).toBe(true);
    expect(isFollowupRun(withStages(["collect", "triage", "address-a1", "publish"]))).toBe(true);
  });

  it("does not match a /shipit run, including one still in flight", () => {
    expect(isFollowupRun(withStages(["setup", "plan", "fix-c0-a1", "pr"]))).toBe(false);
    expect(isFollowupRun(withStages([]))).toBe(false);
  });
});

describe("narrowLabel", () => {
  it("keeps a label that fits and cuts a longer one without an ellipsis", () => {
    expect(narrowLabel("tests", 5)).toBe("tests");
    expect(narrowLabel("correctness", 4)).toBe("corr");
  });
});

describe("runLabel", () => {
  it("uses the PR number when there is one", () => {
    expect(runLabel({ id: "20261128-154210", prNumber: 349 })).toBe("PR #349");
  });

  it("tells runs without a PR apart by when they started", () => {
    expect(runLabel({ id: "20261128-154210", prNumber: null })).toBe("11-28 15:42");
    expect(runLabel({ id: "hand-made", prNumber: null })).toBe("hand-made");
  });
});

describe("gateList", () => {
  it("lists each recorded gate command once and skips unrecorded ones", () => {
    expect(gateList(["make check", "", "npm test", "make check"])).toBe("make check / npm test");
  });
});

describe("a judge with no verdict yet", () => {
  const judge = (status: string) => ({ id: "judge-c0", type: "judge", status, detail: {} });

  it("has no verdict while running, or when its artifact is missing", () => {
    expect(judgeVerdict({ status: "running" })).toBeNull();
    expect(judgeVerdict({ status: "info" })).toBeNull();
    expect(judgeVerdict({ status: "pass" })).toBe("pass");
    expect(judgeVerdict({ status: "fail" })).toBe("fail");
  });

  it("is never reported to the run registry as a failure", () => {
    const run = buildRun("20260101-000000", {
      manifest: {},
      stages: [judge("running")],
      archive: undefined,
      reviewLenses: {},
      pr: null,
      prNumber: null,
      pending: [],
    } as unknown as ParsedRun);
    expect(toRegistrySummary(derive(run)).judgeChain).toEqual(["pending"]);
  });
});

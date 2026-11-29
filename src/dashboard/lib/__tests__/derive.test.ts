import { describe, expect, it } from "vitest";
import { buildRun, deriveRepoIdentity, fmtTokens, parseRunIdToIso } from "../derive";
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

  it("falls back to a placeholder when manifest.repo itself is missing", () => {
    const manifest = {} as Manifest;
    expect(deriveRepoIdentity(manifest, undefined)).toBe("unknown-repo");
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

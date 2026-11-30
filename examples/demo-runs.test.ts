/**
 * Checks the demo dataset against the dashboard's own code:
 *
 *  1. Every artifact file parses against its zod schema in lib/schema.ts with
 *     no field silently degraded. The schemas use `.catch(undefined)`, so a
 *     plain parse never fails; instead this compares the parsed value with
 *     the raw JSON and reports any field the schema dropped or replaced. A
 *     raw `null` read as `undefined` is not a loss (the pipeline writes null
 *     for "not set", e.g. resumed_from and budget_total).
 *     Fields the pipeline writes but the dashboard does not model (listed in
 *     PIPELINE_ONLY_KEYS) are allowed to drop.
 *  2. Every run loads through lib/runs.ts (the same path the pages use) with
 *     no evidence gaps other than the one the legacy run records on purpose.
 *
 * Run from src/dashboard (it resolves zod and vitest from there):
 *
 *   npx vitest run --root ../.. --globals examples/
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ZodType } from "zod";
import * as S from "../src/dashboard/lib/schema";
import { listRuns, listRepos } from "../src/dashboard/lib/runs";
import { correlateFindings, buildTraceability } from "../src/dashboard/lib/findings";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, "demo-runs");
const RUNS = path.join(ROOT, "runs");

/** Written by task-pipeline.js, not modelled by lib/schema.ts. */
const PIPELINE_ONLY_KEYS = new Set([
  "schema_version", // manifest
  "open_questions",
  "setup",
  "deslop",
  "testDeslop",
  "fixes",
  "implParts",
  "gate",
  "wip",
  "verify_fix_concerns",
  "tasks", // manifest.impl.tasks (per-task implement results)
  "tree_fingerprint", // gate
  // manifest keys only /shipit-followup (watch-pr-comments.js) writes
  "comments_seen",
  "changed",
  "replies_intended",
  "publish",
  "triage",
  "fix",
]);

function schemaFor(rel: string): ZodType | null {
  const name = path.basename(rel);
  if (rel.startsWith("gates/")) return S.GateSchema;
  if (name === "00-setup.json") return S.SetupSchema;
  if (name.startsWith("01-locate.")) return S.LocateSchema;
  if (name === "02-plan.json") return S.PlanSchema;
  if (name.startsWith("03-implement.")) return S.ImplementSchema;
  if (name === "04-deslop.json") return S.DeslopSchema;
  if (name === "04b-deslop-tests.json") return S.TestDeslopSchema;
  if (name.startsWith("05-review.")) return S.ReviewSchema;
  if (name.startsWith("06-judge.")) return S.JudgeSchema;
  if (name.startsWith("07-fix.")) return S.FixSchema;
  if (name.startsWith("08-verify.")) return S.VerifySchema;
  if (name === "09-pr.json") return S.PrSchema;
  // /shipit-followup (watch-pr-comments.js)
  if (name === "01-collect.json") return S.CollectSchema;
  if (name === "02-triage.json") return S.TriageSchema;
  if (name.startsWith("03-address.")) return S.FixSchema;
  if (name === "04-publish.json") return S.PublishSchema;
  if (name === "manifest.json") return S.ManifestSchema;
  if (name === "archive.json") return S.ArchiveSchema;
  return null;
}

/** Every place where `raw` holds a value that `parsed` lost or changed. */
function degraded(raw: unknown, parsed: unknown, at: string, out: string[]) {
  if (raw === null && parsed === undefined) return;
  if (raw === null || typeof raw !== "object") {
    if (raw !== parsed) out.push(`${at}: ${JSON.stringify(raw)} became ${JSON.stringify(parsed)}`);
    return;
  }
  if (Array.isArray(raw)) {
    if (!Array.isArray(parsed)) {
      out.push(`${at}: array became ${JSON.stringify(parsed)}`);
      return;
    }
    raw.forEach((v, i) => degraded(v, parsed[i], `${at}[${i}]`, out));
    return;
  }
  if (parsed === null || typeof parsed !== "object") {
    out.push(`${at}: object became ${JSON.stringify(parsed)}`);
    return;
  }
  for (const [k, v] of Object.entries(raw)) {
    const p = (parsed as Record<string, unknown>)[k];
    if (p === undefined && v !== undefined && v !== null) {
      if (!PIPELINE_ONLY_KEYS.has(k)) out.push(`${at}.${k}: dropped by the schema`);
      continue;
    }
    degraded(v, p, `${at}.${k}`, out);
  }
}

function walk(dir: string, base = dir): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p, base) : [path.relative(base, p)];
  });
}

const runIds = fs
  .readdirSync(RUNS)
  .filter((n) => n !== "by-pr")
  .toSorted();

describe("demo runs: every artifact matches lib/schema.ts", () => {
  it("has runs to check", () => {
    expect(runIds.length).toBeGreaterThanOrEqual(8);
  });

  for (const id of runIds) {
    it(id, () => {
      const dir = path.join(RUNS, id);
      const problems: string[] = [];
      const nodeIds = new Set<string>();
      const timelineIds = new Set<string>();
      for (const rel of walk(dir)) {
        const text = fs.readFileSync(path.join(dir, rel), "utf8");
        if (rel.endsWith(".jsonl")) {
          const schema = rel === "nodes.jsonl" ? S.NodeFactSchema : S.TimelineEntrySchema;
          text
            .split("\n")
            .filter((l) => l.trim())
            .forEach((line, i) => {
              const raw = JSON.parse(line);
              degraded(raw, schema.parse(raw), `${rel}:${i + 1}`, problems);
              if (rel === "nodes.jsonl" && !raw.event) {
                nodeIds.add(raw.id);
                if (raw.artifactPath && !fs.existsSync(path.join(dir, raw.artifactPath))) {
                  problems.push(`${rel}:${i + 1}: artifactPath ${raw.artifactPath} does not exist`);
                }
              }
              if (rel === "timeline.jsonl") timelineIds.add(raw.stage);
            });
          continue;
        }
        const schema = schemaFor(rel);
        if (!schema) {
          problems.push(`${rel}: no schema for this file`);
          continue;
        }
        const raw = JSON.parse(text);
        degraded(raw, schema.parse(raw), rel, problems);
      }
      for (const n of nodeIds) {
        if (!timelineIds.has(n)) problems.push(`nodes.jsonl: ${n} has no timeline.jsonl entry`);
      }
      expect(problems).toEqual([]);
    });
  }
});

describe("demo runs: the dashboard loads them", () => {
  beforeAll(() => {
    process.env.SHIPIT_ROOT = ROOT;
  });

  it("lists every run once, with the expected outcomes", async () => {
    const runs = await listRuns();
    expect(runs.map((d) => d.run.id).toSorted()).toEqual(runIds);
    const statuses = Object.fromEntries(runs.map((d) => [d.run.id, d.run.status]));
    expect(new Set(Object.values(statuses))).toEqual(
      new Set([
        "pr_opened",
        "addressed",
        "nothing_to_do",
        "blocked",
        "baseline_red",
        "needs_input",
        "budget_exhausted",
        "pr_failed",
        "in_progress",
      ]),
    );
  });

  it("has no evidence gaps except the legacy run's missing implement artifact", async () => {
    const runs = await listRuns();
    const gaps = runs.flatMap((d) => d.gapStages.map((s) => `${d.run.id}/${s.id}`));
    expect(gaps).toEqual(["20261106-160455/implement-t1-a1"]);
  });

  it("parses every stage with a status and a timestamp", async () => {
    const runs = await listRuns();
    for (const d of runs) {
      for (const s of d.stages) {
        expect(s.at, `${d.run.id}/${s.id}`).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
        expect(["pass", "fail", "info", "running"]).toContain(s.status);
      }
    }
  });

  it("builds findings and traceability for every finished run", async () => {
    const runs = await listRuns();
    for (const d of runs.filter((r) => r.run.status === "pr_opened")) {
      const rows = buildTraceability(d.run);
      expect(rows.length, d.run.id).toBeGreaterThan(0);
      expect(rows.every((r) => r.verdict === "proven"), d.run.id).toBe(true);
      correlateFindings(d.run);
    }
  });

  it("reads the newer manifest fields", async () => {
    const runs = await listRuns();
    // A follow-up run's manifest is a smaller rollup: no counts or token total.
    const finished = runs.filter(
      (d) =>
        d.run.status !== "in_progress" &&
        d.run.id !== "20261106-160455" &&
        !d.run.id.startsWith("pr-"),
    );
    for (const d of finished) {
      expect(d.run.startedAt, d.run.id).toMatch(/Z$/);
      expect(d.run.counts.gate_runs, d.run.id).toBeTypeOf("number");
    }
  });

  it("groups runs into repos", async () => {
    const repos = await listRepos();
    expect(repos.map((r) => r.repo)).toContain("acme/payments-api");
    expect(repos.map((r) => r.repo)).toContain("acme/web-console");
    expect(repos.map((r) => r.repo)).toContain("acme/search-indexer");
  });

  it("puts every run of a repo in one group, including runs with no PR", async () => {
    const repos = await listRepos();
    // Three real repos plus the in-flight run, which records no repo at all.
    expect(repos.map((r) => r.repo).toSorted()).toEqual([
      "acme/payments-api",
      "acme/search-indexer",
      "acme/web-console",
      "not-recorded",
    ]);
    const web = repos.find((r) => r.repo === "acme/web-console")!;
    expect(web.runs.map((d) => d.run.id).toSorted()).toEqual([
      "20261106-160455",
      "20261117-111840",
      "pr-93-20261129-101500",
    ]);
  });

  it("reads the verify-catch delta review, whose cycle is a string", async () => {
    const d = (await listRuns()).find((r) => r.run.id === "20261117-111840")!;
    const delta = d.stages.filter((s) => s.type === "review" && typeof s.cycle === "string");
    expect(delta.map((s) => s.cycle)).toEqual(["verify-a1", "verify-a1"]);
    expect(d.run.reviewLenses["review_cverify-a1"]).toHaveLength(2);
  });

  it("reads follow-up runs whose manifest.pr is a bare number", async () => {
    const runs = await listRuns();
    const addressed = runs.find((r) => r.run.status === "addressed")!;
    const idle = runs.find((r) => r.run.status === "nothing_to_do")!;
    expect(addressed.run.prNumber).toBe(93);
    expect(addressed.stages.map((s) => s.id)).toEqual([
      "collect",
      "triage",
      "address-a1",
      "gate-a1",
      "publish",
    ]);
    expect(idle.run.prNumber).toBe(219);
    expect(idle.stages.map((s) => s.id)).toEqual(["collect"]);
  });
});

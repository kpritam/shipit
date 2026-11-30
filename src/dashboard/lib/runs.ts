import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { buildRun, buildServices, canonicalizeRepos, derive } from "./derive";
import type { DerivedRun, Service } from "./derive";
import { parseRun } from "./parse-run";
import type { GateFile, ReadArtifact } from "./parse-run";

/**
 * The only module that touches `node:fs`. Resolves `$SHIPIT_ROOT` (default
 * `~/.shipit`), reads `runs/<runId>/`, and resolves+dedupes `runs/by-pr/`
 * symlinks per docs/dashboard-prompt.md. Read-only: nothing here ever writes,
 * triggers, or deletes a run.
 *
 * Cache: keyed on the run directory's own mtime (bumped by every stage file a
 * running pipeline adds), so a finished run is parsed once and every later
 * request is free until something changes on disk.
 *
 * Trade-off, stated rather than hidden: every run here gets the FULL parse
 * (every stage artifact, every review-lens file) rather than a manifest-only
 * fast path, because the Overview Wall's own panels (judge-cycle chains,
 * verify-catch flags, evidence-gap counts) need full stage detail even for
 * the fleet-wide list - a manifest-only path would still need a second full
 * read the moment any panel below it rendered. The mtime cache is what
 * actually buys the "stay fast at scale" property the design doc asks for,
 * exactly as its own "Rejected: SQLite ingestion" section argues; revisit
 * with a manifest-only list path only if a measured run count makes this a
 * real bottleneck, not speculatively.
 */

function shipitRoot(): string {
  const configured = process.env.SHIPIT_ROOT;
  if (!configured) {
    return path.join(os.homedir(), ".shipit");
  }
  // Node never expands `~` the way an interactive shell does, and env vars
  // reach this process however they were set (npm script, launcher config,
  // etc.) - some of those paths never pass through a shell that would expand it.
  if (configured === "~") {
    return os.homedir();
  }
  if (configured.startsWith("~/")) {
    return path.join(os.homedir(), configured.slice(2));
  }
  return configured;
}

function runsRoot(): string {
  return path.join(shipitRoot(), "runs");
}

async function readTextFile(p: string): Promise<string | undefined> {
  try {
    return await fs.readFile(p, "utf8");
  } catch {
    return undefined;
  }
}

async function readJsonFile(p: string): Promise<unknown | undefined> {
  const raw = await readTextFile(p);
  if (raw == null) {
    return undefined;
  }
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

async function dirMtimeMs(dir: string): Promise<number> {
  try {
    const stat = await fs.stat(dir);
    return stat.mtimeMs;
  } catch {
    return 0;
  }
}

async function listGateFiles(dir: string): Promise<GateFile[]> {
  const gatesDir = path.join(dir, "gates");
  let names: string[];
  try {
    names = await fs.readdir(gatesDir);
  } catch {
    return [];
  }
  const byLabel = new Map<string, GateFile>();
  for (const name of names) {
    const m = /^(\d+)-(.+)\.(json|log)$/.exec(name);
    if (!m) {
      continue;
    }
    const label = m[2];
    const ext = m[3];
    const existing = byLabel.get(label!) ?? { label: label!, jsonRelPath: "", logRelPath: "" };
    if (ext === "json") {
      existing.jsonRelPath = `gates/${name}`;
    } else {
      existing.logRelPath = `gates/${name}`;
    }
    byLabel.set(label!, existing);
  }
  return [...byLabel.values()];
}

interface CacheEntry {
  mtime: number;
  derived: DerivedRun;
}
const cache = new Map<string, CacheEntry>();

async function loadDerivedRun(runId: string, dir: string): Promise<DerivedRun> {
  const cached = cache.get(dir);
  // A run directory only changes while the run is in progress - `manifest.json`
  // is written by the pipeline's last stage, so once a run has one, its
  // directory is done changing forever (this app is read-only and nothing
  // else writes to `$SHIPIT_ROOT`). Skipping the mtime stat entirely for an
  // already-finished run is what keeps `listRuns()` fast at fleet scale: a
  // thousand finished runs and a handful in flight pay the stat cost only for
  // the handful still moving, instead of once per run on every request.
  if (cached && cached.derived.run.status !== "in_progress") {
    return cached.derived;
  }

  const mtime = await dirMtimeMs(dir);
  if (cached && cached.mtime === mtime) {
    return cached.derived;
  }

  const readArtifact: ReadArtifact = (relPath) => readJsonFile(path.join(dir, relPath));
  const [manifestRaw, timelineRaw, nodesRaw, archiveRaw, gateFiles] = await Promise.all([
    readJsonFile(path.join(dir, "manifest.json")),
    readTextFile(path.join(dir, "timeline.jsonl")),
    readTextFile(path.join(dir, "nodes.jsonl")),
    readJsonFile(path.join(dir, "archive.json")),
    listGateFiles(dir),
  ]);

  const parsed = await parseRun({
    manifestRaw,
    timelineRaw,
    nodesRaw,
    archiveRaw,
    gateFiles,
    readArtifact,
  });
  const run = buildRun(runId, parsed);
  const derived = derive(run);
  cache.set(dir, { mtime, derived });
  return derived;
}

interface RunDirEntry {
  id: string;
  dir: string;
}

/** Every run dir under `runs/`, plus every `runs/by-pr/<repo>#<pr>` symlink
 * resolved and deduped against what direct listing already found - a run
 * must never appear twice. */
async function listRunDirs(): Promise<RunDirEntry[]> {
  const root = runsRoot();
  let names: string[];
  try {
    names = await fs.readdir(root);
  } catch {
    return [];
  }

  const dirNames = names.filter((name) => name !== "by-pr");
  const dirReals = await Promise.all(
    dirNames.map((name) => fs.realpath(path.join(root, name)).catch(() => path.join(root, name))),
  );

  const seenReal = new Set<string>();
  const result: RunDirEntry[] = [];
  for (let i = 0; i < dirNames.length; i++) {
    const name = dirNames[i]!;
    const real = dirReals[i]!;
    if (seenReal.has(real)) {
      continue;
    }
    seenReal.add(real);
    result.push({ id: name, dir: path.join(root, name) });
  }

  const byPrRoot = path.join(root, "by-pr");
  let aliasNames: string[] = [];
  try {
    aliasNames = await fs.readdir(byPrRoot);
  } catch {
    // no by-pr directory yet
  }
  const aliasReals = await Promise.all(
    aliasNames.map((name) => fs.realpath(path.join(byPrRoot, name)).catch(() => null)),
  );
  for (let i = 0; i < aliasNames.length; i++) {
    const real = aliasReals[i];
    if (!real || seenReal.has(real)) {
      continue;
    }
    seenReal.add(real);
    result.push({ id: path.basename(real), dir: real });
  }

  return result;
}

/** Every run, newest first. Read-only, no write path exists anywhere in this
 * module. */
export async function listRuns(): Promise<DerivedRun[]> {
  const dirs = await listRunDirs();
  const derived = await Promise.all(dirs.map((d) => loadDerivedRun(d.id, d.dir)));
  // Repo identity is only settled across runs, so it is resolved here, after the
  // per-run cache, and every caller (home, repo page, trends, console) agrees.
  return canonicalizeRepos(derived).toSorted((a, b) => b.run.id.localeCompare(a.run.id));
}

export async function getRun(runId: string): Promise<DerivedRun | null> {
  const runs = await listRuns();
  return runs.find((d) => d.run.id === runId) ?? null;
}

/** Group-by over `listRuns()` - no extra filesystem walk. */
export async function listRepos(): Promise<Service[]> {
  return buildServices(await listRuns());
}

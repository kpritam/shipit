#!/usr/bin/env node
/**
 * Generates the demo dataset under examples/demo-runs/runs/ - a fictional
 * fleet of ShipIt runs across three made-up repos (acme/payments-api,
 * acme/web-console, acme/search-indexer), so the dashboard can be viewed
 * without running the pipeline:
 *
 *   node examples/generate-demo-runs.mjs
 *   cd src/dashboard && SHIPIT_ROOT="$(pwd)/../../examples/demo-runs" npm run dev
 *
 * Deterministic: content is authored below, and every duration, hash and
 * token count comes from a PRNG seeded by the run id. Running it twice gives
 * byte-identical output.
 *
 * Every file mirrors what .claude/workflows/task-pipeline.js writes: the same
 * file names (00-setup.json ... 09-pr.json, gates/NN-<label>.json), the same
 * timeline.jsonl / nodes.jsonl line shapes, the same manifest rollup (tally()
 * is reproduced exactly) and the same stage ids, parentIds, groupIds and
 * model/effort choices per stage. Model aliases are written as full model ids.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, "demo-runs", "runs");
const RUN_ROOT = "/home/dev/.shipit/runs"; // path recorded inside artifacts

const MODEL = {
  haiku: "claude-haiku-5-5",
  sonnet: "claude-sonnet-5-5",
  opus: "claude-opus-5-5",
};

/* ------------------------------------------------------------------ *
 * Deterministic randomness
 * ------------------------------------------------------------------ */
function hashString(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
function mulberry32(seed) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const outcomeOf = (v) =>
  typeof v?.passed === "boolean" ? v.passed : typeof v?.pass === "boolean" ? v.pass : undefined;
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
const runIdToMs = (id) => {
  const m = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})$/.exec(id);
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
};

/* ------------------------------------------------------------------ *
 * One simulated pipeline run. Walks the same stage order as
 * task-pipeline.js and records every file it would have written.
 * ------------------------------------------------------------------ */
class Run {
  constructor(spec) {
    this.spec = spec;
    this.rng = mulberry32(hashString(spec.id));
    this.t = spec.startMs ?? runIdToMs(spec.id);
    this.runDir = `${RUN_ROOT}/${spec.id}`;
    this.files = {}; // relPath -> JSON value
    this.events = []; // {file: 'timeline'|'nodes', at, seq, line}
    this.trace = []; // manifest.stages
    this.gateSeq = 0;
    this.seq = 0;
    this.legacy = Boolean(spec.legacy);
  }

  secs(lo, hi) {
    return Math.round((lo + this.rng() * (hi - lo)) * 1000);
  }
  hex(n) {
    let s = "";
    for (let i = 0; i < n; i++) {
      s += Math.floor(this.rng() * 16).toString(16);
    }
    return s;
  }

  /** Legacy runs (written before nodes.jsonl existed) used `stage:suffix`
   * names in timeline.jsonl and the manifest for judge and gate stages. */
  traceName(id) {
    if (!this.legacy) {
      return id;
    }
    if (id.startsWith("gate-")) {
      return `gate:${id.slice(5)}`;
    }
    if (id.startsWith("judge-")) {
      return `judge:${id.slice(6)}`;
    }
    return id;
  }

  push(file, at, line) {
    this.events.push({ file, at, seq: this.seq++, line });
  }

  /** announce(): the stage's own agent appends a `started` line first. */
  started(id, at) {
    if (!this.legacy) {
      this.push("nodes", at, { id, event: "started", at: iso(at) });
    }
  }

  /** persist(): writes the artifact, a timeline line and the node fact line.
   * Returns the time the persist agent finished. */
  persist(relPath, id, value, phaseName, meta, at) {
    const done = at + this.secs(4, 11);
    this.files[relPath] = value;
    this.push("timeline", done, this.timelineLine(id, relPath, value, meta, done));
    if (meta && !this.legacy) {
      this.push("nodes", done, {
        id,
        artifactPath: relPath,
        workflowPhase: phaseName,
        ...meta,
        model: MODEL[meta.model] ?? meta.model,
      });
    }
    return done;
  }

  /** timelineLine(): newer runs describe each completed stage in full. */
  timelineLine(id, relPath, value, meta, at) {
    if (this.legacy) {
      return { stage: this.traceName(id), at: iso(at) };
    }
    const ok = outcomeOf(value);
    return {
      stage: id,
      event: "completed",
      artifact: relPath,
      ...(meta?.type ? { type: meta.type } : {}),
      ...(meta?.model ? { model: MODEL[meta.model] ?? meta.model } : {}),
      ...(meta?.effort ? { effort: meta.effort } : {}),
      ...(ok === undefined ? {} : { ok }),
      at: iso(at),
    };
  }

  keep(id, value, meta) {
    this.trace.push({ stage: this.traceName(id), value, meta });
  }

  /** gate(): runs the gate command and records a verdict. */
  gate(label, phaseName, target, at, outcome = {}) {
    const n = String(++this.gateSeq).padStart(2, "0");
    const id = `gate-${label}`;
    const start = at + this.secs(1, 4);
    this.started(id, start);
    const end = start + this.secs(...(this.spec.gateSecs ?? [70, 190]));
    const failures = outcome.failures ?? [];
    const value = {
      passed: failures.length === 0,
      command: this.spec.gate,
      failures,
      total_failures: failures.length,
      log_path: `${this.runDir}/gates/${n}-${label}.log`,
      tree_fingerprint: this.hex(64),
    };
    const meta = {
      type: "gate",
      model: "haiku",
      effort: "low",
      agentType: "shipit-gate",
      target,
      parentIds: [target],
    };
    this.keep(id, value, meta);
    const done = this.persist(`gates/${n}-${label}.json`, id, value, phaseName, meta, end);
    return { value, done };
  }

  /** gatedLoop(): bounded attempts, last attempt escalates to opus. */
  gatedLoop({ label, phaseName, attempts, max, agentType, artifact, nodeMeta, secs }) {
    let last = null;
    for (let i = 0; i < attempts.length; i++) {
      const n = i + 1;
      const a = attempts[i];
      const model = n === max && max > 1 ? "opus" : "sonnet";
      const id = `${label}-a${n}`;
      const start = this.t + this.secs(2, 6);
      this.started(id, start);
      const end = start + this.secs(...secs);
      const meta = { model, effort: "xhigh", agentType, ...nodeMeta(n) };
      this.keep(id, a.result, meta);
      if (!a.missingArtifact) {
        this.persist(artifact(n), id, a.result, phaseName, meta, end);
      } else {
        // The agent answered but its artifact never reached disk.
        this.push("timeline", end + this.secs(4, 9), {
          stage: this.traceName(id),
          at: iso(end + this.secs(4, 9)),
        });
      }
      const g = this.gate(id, phaseName, id, end, a.gate);
      this.t = g.done;
      last = { result: a.result, gate: g.value, attempts: n };
      if (g.value.passed) {
        break;
      }
    }
    return last;
  }

  /** A plain single-agent stage: started -> work -> persist. */
  stage(id, relPath, value, phaseName, meta, secs) {
    const start = this.t + this.secs(2, 6);
    this.started(id, start);
    const end = start + this.secs(...secs);
    this.keep(id, value, meta);
    this.t = this.persist(relPath, id, value, phaseName, meta, end);
  }

  /** parallel(): every branch starts together, the stage after waits for
   * the slowest. `branches` = [{id, relPath, value, meta, secs, running?}]. */
  parallel(phaseName, branches) {
    const t0 = this.t;
    let latest = t0;
    const order = branches
      .map((b) => {
        const start = t0 + this.secs(1, 5);
        return { b, start, end: start + this.secs(...b.secs) };
      })
      .sort((x, y) => x.end - y.end);
    for (const { b, start, end } of order) {
      this.started(b.id, start);
      if (b.running) {
        continue;
      }
      this.keep(b.id, b.value, b.meta);
      latest = Math.max(latest, this.persist(b.relPath, b.id, b.value, phaseName, b.meta, end));
    }
    this.t = latest;
  }
}

/* ------------------------------------------------------------------ *
 * tally() - copied from task-pipeline.js so every manifest count is
 * computed from the stage values, exactly as the pipeline does it.
 * ------------------------------------------------------------------ */
function tally(extra) {
  const e = extra ?? {};
  const findings = (e.reviews ?? []).flatMap((r) => r.findings ?? []);
  const sev = (k) => findings.filter((f) => f.severity === k).length;
  const byLens = {};
  for (const r of e.reviews ?? []) {
    byLens[r.lens] = (byLens[r.lens] ?? 0) + (r.findings ?? []).length;
  }
  return {
    lenses_run: Object.keys(byLens),
    findings_total: findings.length,
    findings_by_severity: {
      blocker: sev("blocker"),
      major: sev("major"),
      minor: sev("minor"),
      unknown: sev("unknown"),
    },
    findings_by_lens: byLens,
    must_fix: (e.judge?.must_fix ?? []).length,
    deferred: (e.judge?.deferred ?? []).length,
    dropped: (e.judge?.dropped ?? []).length,
    fix_cycles: (e.fixes ?? []).length,
    slop_removed: (e.deslop?.removed ?? []).length,
    tests_removed: e.testDeslop?.tests_removed ?? 0,
    tasks_implemented: (e.impl?.tasks ?? []).length,
    criteria_total: (e.plan?.acceptance_criteria ?? []).length,
    criteria_proven: (e.verify?.verdicts ?? []).filter((v) => v.verdict === "proven").length,
  };
}

/* attemptCounts() and stageRecords() - also copied from task-pipeline.js. */
function attemptCounts(trace) {
  const n = (re) => trace.filter((t) => re.test(t.stage)).length;
  const gates = trace.filter((t) => t.stage.startsWith("gate-"));
  return {
    gate_runs: gates.length,
    gates_failed: gates.filter((g) => g.value?.passed === false).length,
    implement_attempts: n(/^implement-.+-a\d+$/),
    fix_attempts: n(/^fix-.+-a\d+$/),
    verify_attempts: n(/^verify-a\d+$/),
  };
}

function stageRecords(trace) {
  return trace
    .filter((t) => t.meta)
    .map((t) => {
      const ok = outcomeOf(t.value);
      return {
        stage: t.stage,
        type: t.meta.type ?? null,
        model: MODEL[t.meta.model] ?? t.meta.model ?? null,
        effort: t.meta.effort ?? null,
        agent_type: t.meta.agentType ?? null,
        ...(t.meta.taskId ? { task_id: t.meta.taskId } : {}),
        ...(t.meta.cycle != null ? { cycle: t.meta.cycle } : {}),
        ...(ok === undefined ? {} : { ok }),
      };
    });
}

const LENS_FOCUS_ORDER =["standards", "criteria", "correctness", "security"];

/* ------------------------------------------------------------------ *
 * The pipeline walk
 * ------------------------------------------------------------------ */
function simulate(spec) {
  const R = new Run(spec);
  const repoPath = `/home/dev/src/acme/${spec.repo}`;
  const trivial = spec.setup.size === "trivial";
  let status = null;
  let extra = {};

  const finish = (st, ex) => {
    status = st;
    extra = ex;
  };

  /* 0. Setup */
  const setupMeta = { type: "setup", model: "haiku", effort: "low", parentIds: [] };
  const setup = { run_dir_ready: true, ...spec.setup };
  R.stage("setup", "00-setup.json", setup, "Setup", setupMeta, [50, 110]);

  if (!setup.baseline_passed) {
    finish("baseline_red", {
      reason: "the repository did not pass its own gate before the run; nothing was changed",
      setup,
    });
    return writeOut(R, spec, repoPath, status, extra);
  }

  /* 1. Locate */
  let locatedKeys = [];
  if (!trivial) {
    const meta = {
      type: "locate",
      model: "haiku",
      effort: "low",
      agentType: "shipit-locator",
      groupId: "locate",
      parentIds: ["setup"],
    };
    R.parallel(
      "Locate",
      ["symbols", "surface", "tests"].map((axis) => ({
        id: `locate-${axis}`,
        relPath: `01-locate.${axis}.json`,
        value: { axis, ...spec.locate[axis] },
        meta,
        secs: [45, 140],
      })),
    );
    R.keep("locate");
    locatedKeys = ["symbols", "surface", "tests"];
  }

  /* 2. Plan */
  const planModel = trivial ? "sonnet" : "opus";
  const planMeta = {
    type: "plan",
    model: planModel,
    effort: "xhigh",
    agentType: "shipit-planner",
    parentIds: locatedKeys.length ? locatedKeys.map((k) => `locate-${k}`) : ["setup"],
  };
  const plan = spec.plan;
  R.stage("plan", "02-plan.json", plan, "Plan", planMeta, trivial ? [60, 150] : [220, 520]);
  if (plan.open_questions?.length) {
    finish("needs_input", { open_questions: plan.open_questions, plan });
    return writeOut(R, spec, repoPath, status, extra);
  }

  /* 3. Implement */
  const implParts = [];
  const attemptsByTask = {};
  for (const [i, t] of plan.tasks.entries()) {
    const prev = i > 0 ? plan.tasks[i - 1] : null;
    const run = R.gatedLoop({
      label: `implement-${t.id}`,
      phaseName: "Implement",
      max: 3,
      agentType: "shipit-implementer",
      attempts: spec.implement[t.id],
      artifact: (n) => `03-implement.${t.id}.a${n}.json`,
      secs: spec.implSecs ?? [260, 820],
      nodeMeta: (n) => ({
        type: "implement",
        taskId: t.id,
        parentIds: [
          n > 1
            ? `implement-${t.id}-a${n - 1}`
            : prev
              ? `implement-${prev.id}-a${attemptsByTask[prev.id]}`
              : "plan",
        ],
      }),
    });
    attemptsByTask[t.id] = run.attempts;
    implParts.push({ task: t.id, ...run.result });
    if (!run.gate.passed) {
      finish("blocked", {
        reason: spec.blockedReason,
        plan,
        implParts,
        gate: run.gate,
        wip: spec.wip,
      });
      return writeOut(R, spec, repoPath, status, extra);
    }
  }
  const impl = {
    status: implParts.every((p) => p.status === "success") ? "success" : "partial",
    changed_files: [...new Set(implParts.flatMap((p) => p.changed_files ?? []))],
    diff_summary: implParts.map((p) => `${p.task}: ${p.diff_summary}`).join("\n"),
    commit_message: plan.commit_subject,
    deviations: implParts.flatMap((p) => (p.deviations ?? []).map((d) => `[${p.task}] ${d}`)),
    criteria_unmet: implParts.flatMap((p) => p.criteria_unmet ?? []),
    tasks: implParts,
  };
  R.keep("implement");
  const lastTask = plan.tasks.at(-1);

  /* 4. Deslop, then test deslop - each followed by a gate */
  const deslop = spec.deslop;
  R.stage(
    "deslop",
    "04-deslop.json",
    deslop,
    "Deslop",
    {
      type: "deslop",
      model: "sonnet",
      effort: "medium",
      agentType: "shipit-deslop",
      parentIds: [`implement-${lastTask.id}-a${attemptsByTask[lastTask.id]}`],
    },
    [110, 260],
  );
  if (!R.legacy || spec.legacyGates) {
    R.t = R.gate("post-deslop", "Deslop", "deslop", R.t).done;
  }
  const testDeslop = spec.testDeslop;
  if (testDeslop) {
    R.stage(
      "deslop-tests",
      "04b-deslop-tests.json",
      testDeslop,
      "Deslop",
      {
        type: "deslop-tests",
        model: "sonnet",
        effort: "high",
        agentType: "shipit-test-deslop",
        parentIds: ["deslop"],
      },
      [120, 280],
    );
    R.t = R.gate("post-test-deslop", "Deslop", "deslop-tests", R.t).done;
  }

  /* 5-7. Review panel, judge, bounded fix cycles */
  const allReviews = [];
  const fixes = [];
  let judge = null;
  let lastJudgeId = null;
  let parentId = testDeslop ? "deslop-tests" : "deslop";
  for (const [cycle, c] of spec.cycles.entries()) {
    const lensKeys = LENS_FOCUS_ORDER.filter((k) => k in c.lenses);
    const reviews = lensKeys.map((k) => ({
      lens: k,
      findings: c.lenses[k].findings ?? c.lenses[k],
      coverage_notes: c.lenses[k].coverage_notes ?? defaultCoverage(k),
    }));
    R.parallel(
      "Review",
      reviews.map((r) => ({
        id: `review-${r.lens}-c${cycle}`,
        relPath: `05-review.c${cycle}.${r.lens}.json`,
        value: r,
        running: c.running?.includes(r.lens),
        meta: {
          type: "review",
          model: "sonnet",
          effort: "high",
          agentType: "shipit-reviewer",
          cycle,
          groupId: `review-c${cycle}`,
          parentIds: [parentId],
        },
        secs: [170, 460],
      })),
    );
    if (c.running?.length) {
      // In flight: the panel is still out, nothing after it exists yet.
      return writeOut(R, spec, repoPath, null, null);
    }
    allReviews.push(...reviews);

    const judgeId = `judge-c${cycle}`;
    lastJudgeId = judgeId;
    const escalate =
      cycle === 0 || (fixes.at(-1)?.resolutions ?? []).some((r) => r.action !== "fixed");
    judge = c.judge;
    R.stage(
      judgeId,
      `06-judge.c${cycle}.json`,
      judge,
      "Judge",
      {
        type: "judge",
        model: escalate ? "opus" : "sonnet",
        effort: escalate ? "max" : "high",
        agentType: "shipit-judge",
        cycle,
        parentIds: lensKeys.map((k) => `review-${k}-c${cycle}`),
      },
      escalate ? [200, 420] : [110, 230],
    );
    if (judge.pass && !(judge.must_fix ?? []).length) {
      break;
    }
    const fixRun = R.gatedLoop({
      label: `fix-c${cycle}`,
      phaseName: "Fix",
      max: 2,
      agentType: "shipit-fixer",
      attempts: c.fix,
      artifact: (n) => `07-fix.c${cycle}.a${n}.json`,
      secs: [180, 520],
      nodeMeta: (n) => ({
        type: "fix",
        cycle,
        parentIds: [n > 1 ? `fix-c${cycle}-a${n - 1}` : judgeId],
      }),
    });
    fixes.push(fixRun.result);
    parentId = `fix-c${cycle}-a${fixRun.attempts}`;
  }

  if (spec.budgetStop) {
    // overBudget() fires before Verify: the run stops and lands a draft.
    finish("budget_exhausted", {
      reason: spec.budgetStop,
      plan,
      impl,
      deslop,
      testDeslop,
      reviews: allReviews,
      judge,
      fixes,
      wip: spec.wip,
    });
    return writeOut(R, spec, repoPath, status, extra);
  }

  /* 9. Verify, with one verify-catch fix allowed */
  let verify = null;
  let lastVerifyId = null;
  let verifyFixAttempts = null;
  for (const [i, v] of spec.verify.entries()) {
    const attempt = i + 1;
    const verifyId = `verify-a${attempt}`;
    lastVerifyId = verifyId;
    verify = { evidence_dir: `${R.runDir}/verify/`, ...v.result };
    R.stage(
      verifyId,
      `08-verify.a${attempt}.json`,
      verify,
      "Verify",
      {
        type: "verify",
        model: "sonnet",
        effort: "high",
        agentType: "shipit-verifier",
        parentIds: [
          attempt > 1 ? `fix-verify-a${attempt - 1}-a${verifyFixAttempts}` : lastJudgeId,
        ],
      },
      [300, 700],
    );
    if (verify.passed) {
      break;
    }
    const vfix = R.gatedLoop({
      label: `fix-verify-a${attempt}`,
      phaseName: "Fix",
      max: 2,
      agentType: "shipit-fixer",
      attempts: v.fix,
      artifact: (n) => `07-fix.verify-a${attempt}.a${n}.json`,
      secs: [200, 480],
      nodeMeta: (n) => ({
        type: "fix",
        parentIds: [n > 1 ? `fix-verify-a${attempt}-a${n - 1}` : verifyId],
      }),
    });
    fixes.push(vfix.result);
    verifyFixAttempts = vfix.attempts;

    /* A verify-catch fix edits code after the judge passed it, so the pipeline
     * re-reviews just that delta with the criteria and correctness lenses
     * (reviewLens(lens, plan, 'Verify', `verify-a${attempt}`, fixId)). Their
     * cycle is the string "verify-a1", not a number, and no judge follows. */
    const cyc = `verify-a${attempt}`;
    const fixId = `fix-verify-a${attempt}-a${vfix.attempts}`;
    const delta = ["criteria", "correctness"].map((lens) => ({
      lens,
      findings: v.delta?.[lens] ?? [],
      coverage_notes: v.deltaCoverage?.[lens] ?? defaultCoverage(lens),
    }));
    R.parallel(
      "Verify",
      delta.map((r) => ({
        id: `review-${r.lens}-c${cyc}`,
        relPath: `05-review.c${cyc}.${r.lens}.json`,
        value: r,
        meta: {
          type: "review",
          model: "sonnet",
          effort: "high",
          agentType: "shipit-reviewer",
          cycle: cyc,
          groupId: `review-c${cyc}`,
          parentIds: [fixId],
        },
        secs: [90, 240],
      })),
    );
    allReviews.push(...delta);
  }

  /* 10. PR */
  const pr = {
    pr_url: spec.prFailed ? "" : `https://github.com/acme/${spec.repo}/pull/${spec.pr.number}`,
    branch: spec.pr.branch,
    base: "main",
    title: plan.commit_subject,
    commit_sha: R.hex(40),
  };
  R.stage(
    "pr",
    "09-pr.json",
    pr,
    "PR",
    {
      type: "pr",
      model: "haiku",
      effort: "low",
      agentType: "shipit-pr",
      parentIds: [lastVerifyId],
    },
    [40, 95],
  );

  if (spec.prFailed) {
    finish("pr_failed", {
      reason: "the change is complete and verified, but the PR could not be opened",
      plan,
      impl,
      deslop,
      testDeslop,
      reviews: allReviews,
      judge,
      fixes,
      verify,
    });
    return writeOut(R, spec, repoPath, status, extra);
  }
  finish("pr_opened", {
    pr,
    plan,
    impl,
    deslop,
    testDeslop,
    reviews: allReviews,
    judge,
    fixes,
    verify,
    scores: judge.scores,
    verify_fix_concerns: [],
  });
  return writeOut(R, spec, repoPath, status, extra);
}

/* ------------------------------------------------------------------ *
 * /shipit-followup runs (.claude/workflows/watch-pr-comments.js): collect,
 * triage, address, gate, publish. Its manifest is a smaller rollup than
 * task-pipeline.js's, and `pr` is a bare number, not the pr stage's object.
 * ------------------------------------------------------------------ */
function simulateFollowup(spec) {
  const R = new Run({ ...spec, legacy: false });
  const repoPath = `/home/dev/src/acme/${spec.repo}`;
  let status = null;
  let extra = {};
  let gateResult = null;
  let fix = null;

  R.stage(
    "collect",
    "01-collect.json",
    spec.collect,
    "Collect",
    { type: "setup", model: "haiku", effort: "low", parentIds: [] },
    [25, 60],
  );
  const open = spec.collect.comments.filter((c) => !c.resolved);
  if (!open.length) {
    status = "nothing_to_do";
    extra = { pr: spec.pr.number, comments_seen: spec.collect.comments.length };
    return writeFollowup(R, spec, repoPath, status, extra);
  }

  const triage = spec.triage;
  R.stage(
    "triage",
    "02-triage.json",
    triage,
    "Triage",
    { type: "plan", model: "opus", effort: "high", parentIds: ["collect"] },
    [90, 220],
  );
  const toChange = triage.items.filter((i) => i.kind === "code_change");

  if (toChange.length) {
    fix = spec.address;
    const start = R.t + R.secs(2, 6);
    R.started("address-a1", start);
    const end = start + R.secs(180, 420);
    const fixMeta = {
      type: "fix",
      model: "sonnet",
      effort: "xhigh",
      agentType: "shipit-fixer",
      parentIds: ["triage"],
    };
    R.keep("address-a1", fix, fixMeta);
    const done = R.persist("03-address.a1.json", "address-a1", fix, "Address", fixMeta, end);

    const gStart = done + R.secs(1, 4);
    R.started("gate-a1", gStart);
    const gEnd = gStart + R.secs(70, 150);
    gateResult = {
      passed: true,
      command: spec.gate,
      failures: [],
      log_path: `${R.runDir}/gates/a1.log`,
    };
    const gateMeta = {
      type: "gate",
      model: "haiku",
      effort: "low",
      agentType: "shipit-gate",
      parentIds: ["address-a1"],
    };
    R.keep("gate-a1", gateResult, gateMeta);
    R.t = R.persist("gates/a1.json", "gate-a1", gateResult, "Address", gateMeta, gEnd);
  }

  const publish = spec.publish;
  R.stage(
    "publish",
    "04-publish.json",
    { ...publish, ...(publish.pushed ? { commit_sha: R.hex(40) } : {}) },
    "Publish",
    {
      type: "pr",
      model: "haiku",
      effort: "low",
      agentType: "shipit-pr",
      parentIds: [gateResult ? "gate-a1" : "triage"],
    },
    [30, 80],
  );
  status = "addressed";
  extra = {
    pr: spec.pr.number,
    branch: spec.pr.branch,
    changed: toChange.length,
    replies_intended: triage.items.length,
    publish,
    gate: gateResult,
    fix,
    triage,
  };
  return writeFollowup(R, spec, repoPath, status, extra);
}

function writeFollowup(R, spec, repoPath, status, extra) {
  const dir = path.join(OUT, spec.id);
  fs.mkdirSync(dir, { recursive: true });
  const at = R.t + R.secs(3, 8);
  const manifest = {
    schema_version: 1,
    status,
    run_id: spec.runId,
    pr: spec.pr.number,
    repo: repoPath,
    gate_command: spec.gate,
    stages: R.trace.map((t) => t.stage),
    started_at: iso(spec.startMs),
    strong_model: MODEL.opus,
    ...extra,
  };
  R.persist("manifest.json", "manifest", manifest, "Publish", undefined, at);
  for (const [rel, value] of Object.entries(R.files)) {
    const p = path.join(dir, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify(value, null, 2) + "\n");
  }
  const ordered = R.events.toSorted((a, b) => a.at - b.at || a.seq - b.seq);
  const lines = (file) =>
    ordered
      .filter((e) => e.file === file)
      .map((e) => JSON.stringify(e.line))
      .join("\n") + "\n";
  fs.writeFileSync(path.join(dir, "timeline.jsonl"), lines("timeline"));
  fs.writeFileSync(path.join(dir, "nodes.jsonl"), lines("nodes"));
  return { id: spec.id, status, files: Object.keys(R.files).length };
}

function defaultCoverage(lens) {
  return {
    standards:
      "Read the newest patch, then the nearest existing file of each kind it touches. Checked naming, error wrapping, package layout and test structure against the repo's own conventions.",
    criteria:
      "Mapped each acceptance criterion and must-not-change invariant to the code that satisfies it, quoting the line.",
    correctness:
      "Walked null, empty, duplicate and concurrent inputs through every changed function and every caller of a changed signature.",
    security:
      "Checked the new surface for authorization, input bounds, secrets in logs and data exposure in error bodies.",
  }[lens];
}

/* ------------------------------------------------------------------ *
 * Output
 * ------------------------------------------------------------------ */
function writeOut(R, spec, repoPath, status, extra) {
  const dir = path.join(OUT, spec.id);
  fs.mkdirSync(dir, { recursive: true });

  const finished = status != null;
  let manifest = null;
  if (finished) {
    const at = R.t + R.secs(3, 8);
    manifest = {
      schema_version: 1,
      status,
      run_id: spec.id,
      task: spec.task,
      repo: repoPath,
      base_sha: R.hex(40),
      gate_command: spec.gate,
      stages: R.trace.map((t) => t.stage),
      counts: { ...tally(extra), ...attemptCounts(R.trace) },
      started_at: iso(runIdToMs(spec.id)),
      strong_model: MODEL.opus,
      budget_total: spec.budget ?? null,
      stage_records: stageRecords(R.trace),
      resumed_from: null,
      hydrated_stages: [],
      tokens_total: spec.tokens,
      ...extra,
    };
    if (spec.legacy) {
      // Written before the pipeline recorded any of these.
      for (const k of [
        "schema_version",
        "counts",
        "tokens_total",
        "started_at",
        "strong_model",
        "budget_total",
        "stage_records",
        "resumed_from",
        "hydrated_stages",
      ]) {
        delete manifest[k];
      }
    }
    const last = R.trace.at(-1)?.stage;
    R.persist(
      "manifest.json",
      "manifest",
      manifest,
      "Archive",
      { type: "archive", model: "haiku", effort: "low", parentIds: last ? [last] : [] },
      at,
    );
    const archiveStart = at + R.secs(10, 16);
    R.started("archive", archiveStart);
    const archiveDone = archiveStart + R.secs(25, 55);
    R.push("timeline", archiveDone, { stage: "archive", at: iso(archiveDone) });
  }

  const relFiles = Object.keys(R.files).toSorted();
  if (finished) {
    const alias = manifest.pr?.pr_url ? `${spec.repo}#${spec.pr.number}` : null;
    const found = [...relFiles, "timeline.jsonl", ...(R.legacy ? [] : ["nodes.jsonl"])];
    const missing = spec.missingArtifacts ?? [];
    R.files["archive.json"] = {
      manifest_path: `${R.runDir}/manifest.json`,
      ...(alias ? { symlink_path: `${RUN_ROOT}/by-pr/${alias}` } : {}),
      artifacts_found: [...found, "archive.json"].toSorted(),
      missing_artifacts: missing,
    };
  }

  for (const [rel, value] of Object.entries(R.files)) {
    const p = path.join(dir, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify(value, null, 2) + "\n");
  }
  const ordered = R.events.toSorted((a, b) => a.at - b.at || a.seq - b.seq);
  const lines = (file) =>
    ordered
      .filter((e) => e.file === file)
      .map((e) => JSON.stringify(e.line))
      .join("\n") + "\n";
  fs.writeFileSync(path.join(dir, "timeline.jsonl"), lines("timeline"));
  if (!R.legacy) {
    fs.writeFileSync(path.join(dir, "nodes.jsonl"), lines("nodes"));
  }

  if (finished && manifest.pr?.pr_url) {
    const byPr = path.join(OUT, "by-pr");
    fs.mkdirSync(byPr, { recursive: true });
    fs.symlinkSync(`../${spec.id}`, path.join(byPr, `${spec.repo}#${spec.pr.number}`));
  }
  return { id: spec.id, status: status ?? "in_progress", files: Object.keys(R.files).length };
}

/* ------------------------------------------------------------------ *
 * Small authoring helpers
 * ------------------------------------------------------------------ */
const ok = (result) => ({ result, gate: {} });
const f = (file, line, severity, quote, what, fix) => ({ file, line, severity, quote, what, fix });
const sc = (criteria_met, correctness, fits_codebase, simplicity, test_value) => ({
  criteria_met,
  correctness,
  fits_codebase,
  simplicity,
  test_value,
});
const impl = (changed_files, diff_summary, extra = {}) => ({
  status: "success",
  changed_files,
  diff_summary,
  commit_message: extra.commit_message ?? diff_summary.split(".")[0],
  interfaces_produced: extra.interfaces_produced ?? [],
  deviations: extra.deviations ?? [],
  criteria_unmet: extra.criteria_unmet ?? [],
  ...(extra.status ? { status: extra.status } : {}),
});
const proven = (criterion, observed, evidence_file) => ({
  criterion,
  verdict: "proven",
  evidence_file,
  observed,
});

/* ------------------------------------------------------------------ *
 * The runs. Fictional repos, fictional code.
 * ------------------------------------------------------------------ */
const PAY_GATE = "make check";
const WEB_GATE = "npm run check";
const IDX_GATE = "cargo test --workspace";

const RUNS = [];

/* ---------- acme/payments-api ---------------------------------------- */

{
  const criteria = [
    "A repeated POST /v1/refunds with the same Idempotency-Key and body returns the original 201 response and creates no second refund",
    "The same Idempotency-Key with a different request body returns 422 with error code idempotency_key_reused",
    "Idempotency keys expire after 24 hours and the nightly sweeper purges them",
    "Requests without an Idempotency-Key header behave exactly as before",
  ];
  RUNS.push({
    id: "20261104-091522",
    repo: "payments-api",
    task: "Add idempotency keys to POST /v1/refunds so client retries never create duplicate refunds",
    gate: PAY_GATE,
    budget: 6000000,
    tokens: 3412880,
    setup: {
      baseline_passed: true,
      baseline_failures: [],
      baseline_log: `${RUN_ROOT}/20261104-091522/gates/00-baseline.log`,
      size: "standard",
      size_reason: "New table, new middleware and a change to a public endpoint across two packages.",
      repo_notes: "Go 1.24 service. Handlers in internal/api, persistence in internal/store with sqlc. Migrations under db/migrations.",
      compile_scope_command: "go vet ./...",
    },
    locate: {
      symbols: {
        files: [
          { path: "internal/refunds/service.go", why: "CreateRefund is the only writer of the refunds table" },
          { path: "internal/store/refunds.sql.go", why: "sqlc-generated insert used by CreateRefund" },
          { path: "internal/api/middleware.go", why: "existing request-scoped middleware chain to extend" },
        ],
        entrypoints: ["internal/api/refunds.go:CreateRefundHandler"],
        tests: ["internal/refunds/service_test.go"],
        gaps: [],
      },
      surface: {
        files: [
          { path: "internal/api/routes.go", why: "POST /v1/refunds is registered here" },
          { path: "api/openapi.yaml", why: "contract tests assert every documented response" },
        ],
        entrypoints: ["POST /v1/refunds"],
        tests: ["internal/api/contract_test.go"],
        gaps: ["No existing idempotency handling anywhere in the service"],
      },
      tests: {
        files: [
          { path: "internal/api/refunds_test.go", why: "handler tests with an in-memory store" },
          { path: "internal/testutil/pg.go", why: "Testcontainers Postgres helper for store tests" },
        ],
        entrypoints: [],
        tests: ["internal/api/refunds_test.go", "internal/store/store_test.go"],
        gaps: [],
      },
    },
    plan: {
      summary: "Store a hash of each keyed refund request with its response, replay it on a matching retry, reject a key reused with a different body.",
      pr_summary: "Clients can now send an Idempotency-Key header on POST /v1/refunds. A retry with the same key and body gets the original response back; a different body under the same key is rejected with 422. Keys expire after 24 hours.",
      commit_subject: "Add Idempotency-Key support to POST /v1/refunds",
      acceptance_criteria: criteria,
      must_not_change: [
        "The response shape of POST /v1/refunds for requests without the header",
        "The refunds table schema",
      ],
      tasks: [
        {
          id: "t1",
          title: "Add idempotency_keys table and store",
          files: ["db/migrations/0042_idempotency_keys.sql", "internal/idempotency/store.go", "internal/idempotency/store_test.go"],
          steps: [
            "Create idempotency_keys(merchant_id, key, request_hash, response_status, response_body, created_at)",
            "Add Lookup and Save on a Store type backed by sqlc",
            "Add the table to the nightly sweeper with a 24h TTL",
          ],
          verification: "go test ./internal/idempotency/...",
          consumes: [],
          produces: ["idempotency.Store", "idempotency.Record"],
        },
        {
          id: "t2",
          title: "Wire the Idempotency-Key header into POST /v1/refunds",
          files: ["internal/api/middleware.go", "internal/api/refunds.go", "api/openapi.yaml", "internal/api/refunds_test.go"],
          steps: [
            "Add an Idempotent middleware that hashes the body and consults idempotency.Store",
            "Replay the stored response on a hit, return 422 idempotency_key_reused on a hash mismatch",
            "Document the header and the 422 in openapi.yaml",
          ],
          verification: "go test ./internal/api/...",
          consumes: ["idempotency.Store"],
          produces: ["api.Idempotent"],
        },
      ],
      seams: [{ seam: "middleware -> idempotency.Store", sides: ["internal/api/middleware.go", "internal/idempotency/store.go"] }],
      test_plan: [
        "Store tests against Testcontainers Postgres",
        "Handler tests for hit, miss, mismatch and no-header paths",
        "Contract test picks up the new 422 automatically",
      ],
      decisions: [
        { decision: "Scope the middleware to POST /v1/refunds only", why: "The task names one endpoint; other writers can opt in later" },
        { decision: "Hash the raw request body with SHA-256", why: "Matches how the webhook signer already hashes payloads" },
      ],
      open_questions: [],
      standards_skills: [],
      notes: "",
    },
    implement: {
      t1: [
        ok(
          impl(
            ["db/migrations/0042_idempotency_keys.sql", "internal/idempotency/store.go", "internal/idempotency/store_test.go", "internal/sweeper/sweeper.go"],
            "Added the idempotency_keys table, a sqlc-backed Store with Lookup and Save, and registered the table with the nightly sweeper at a 24h TTL.",
            { interfaces_produced: ["idempotency.Store{Lookup(ctx, merchantID, key) (Record, bool, error); Save(ctx, Record) error}"] },
          ),
        ),
      ],
      t2: [
        ok(
          impl(
            ["internal/api/middleware.go", "internal/api/refunds.go", "internal/api/routes.go", "api/openapi.yaml", "internal/api/refunds_test.go"],
            "Added the Idempotent middleware on POST /v1/refunds: replays a stored response on a hit, returns 422 idempotency_key_reused on a body mismatch, and documents both in openapi.yaml.",
          ),
        ),
      ],
    },
    deslop: {
      removed: [
        { file: "internal/idempotency/store.go", what: "Comment restating the function name above Lookup", kind: "comment" },
        { file: "internal/api/middleware.go", what: "Unused bodyLen variable left from an earlier draft", kind: "dead-code" },
        { file: "internal/api/middleware.go", what: "Defensive nil check on a value the router guarantees", kind: "defensive" },
      ],
      left_alone: [{ file: "internal/sweeper/sweeper.go", why: "The long switch mirrors every other table the sweeper owns" }],
      net_lines_delta: -9,
      changed_files: ["internal/idempotency/store.go", "internal/api/middleware.go"],
      behavior_preserved: true,
    },
    testDeslop: {
      removed: [
        {
          file: "internal/idempotency/store_test.go",
          test: "TestRecordFields",
          why: "Asserted struct field assignment; the round-trip test already covers every field",
          level: "unit",
        },
      ],
      kept: [
        { file: "internal/api/refunds_test.go", why: "Each case drives a distinct branch of the middleware" },
        { file: "internal/idempotency/store_test.go", why: "TTL purge test is the only check of the sweeper wiring" },
      ],
      renamed: [
        { from: "TestIdem1", to: "TestCreateRefund_ReplaysStoredResponse", why: "Name now says what the test proves" },
      ],
      observations: ["The handler tests share a fixture builder that could move to testutil later"],
      tests_removed: 1,
      changed_files: ["internal/idempotency/store_test.go", "internal/api/refunds_test.go"],
      gate_still_green: true,
    },
    cycles: [
      {
        lenses: {
          standards: [
            f("internal/api/middleware.go", 88, "minor", "if err != nil { return err }", "Store errors are returned unwrapped, unlike every other middleware in the package", "Wrap with fmt.Errorf(\"lookup idempotency key: %w\", err)"),
            f("internal/idempotency/store.go", 12, "minor", "type IdemRepo struct {", "IdemRepo naming conflicts with the repository convention of a Store suffix", "Rename to IdempotencyStore"),
          ],
          criteria: {
            findings: [],
            coverage_notes: "All four criteria map to code: replay at middleware.go:61, mismatch 422 at middleware.go:74, TTL at sweeper.go:118, no-header passthrough at middleware.go:43.",
          },
          correctness: [
            f("internal/idempotency/store.go", 54, "blocker", "if _, found, _ := s.Lookup(ctx, m, k); !found { s.Save(ctx, rec) }", "Two concurrent requests with the same key can both miss Lookup and both create a refund before either saves its record", "Insert the key first with ON CONFLICT DO NOTHING and only proceed when the insert won"),
            f("internal/api/middleware.go", 52, "major", "sum := sha256.Sum256(body)", "Body hash is over raw bytes, so a retry that reorders JSON keys gets 422 instead of a replay", "Canonicalize the JSON before hashing"),
          ],
          security: [
            f("internal/idempotency/store.go", 31, "major", "WHERE key = $1", "Key lookup is not scoped by merchant_id, so one merchant reusing another merchant's key receives that merchant's cached response", "Add merchant_id to the WHERE clause and the primary key"),
            f("internal/idempotency/store.go", 40, "unknown", "response_body BYTEA NOT NULL", "Cached response bodies include the card last4 in plaintext; unclear whether this table is in PCI scope", "Confirm scope, or store only the refund id and re-render"),
          ],
        },
        judge: {
          pass: false,
          scores: sc(0.82, 0.55, 0.86, 0.8, 0.74),
          must_fix: [
            {
              file: "internal/idempotency/store.go",
              change: "Claim the key with INSERT ... ON CONFLICT DO NOTHING before creating the refund",
              why: "The lookup-then-save race creates exactly the duplicate refund this change exists to prevent",
              raised_by: ["correctness"],
            },
            {
              file: "internal/idempotency/store.go",
              change: "Scope idempotency keys by merchant_id in the lookup and the primary key",
              why: "A new surface that leaks one merchant's refund response to another",
              raised_by: ["security"],
            },
          ],
          deferred: [
            { what: "Body hash over raw bytes means a retry with reordered JSON keys returns 422", why: "Every client SDK retries byte-identical bodies; canonical JSON is a separate API decision" },
            { what: "Cached response bodies include card last4 in plaintext - PCI scope unclear", why: "Needs a compliance call from a human, not a bigger diff" },
          ],
          dropped: [
            { what: "IdemRepo naming conflicts with the repository convention", why: "Factually wrong: the reviewer read an earlier draft; the type is already IdempotencyStore" },
          ],
          recheck_lenses: ["correctness", "security"],
          rationale: "The change meets every criterion on the happy path, but the race and the missing merchant scope both defeat its purpose. Both fixes are local to store.go.",
        },
        fix: [
          ok({
            resolutions: [
              { item: "Claim the key with INSERT ... ON CONFLICT DO NOTHING", action: "fixed", detail: "Save now runs first as a claim; the losing request waits on the stored response.", evidence: "store.go:48-71, new TestConcurrentSameKey with 20 goroutines" },
              { item: "Scope idempotency keys by merchant_id", action: "fixed", detail: "Primary key is now (merchant_id, key); Lookup takes the merchant from the request principal.", evidence: "0042_idempotency_keys.sql:3, store.go:31" },
            ],
            out_of_scope_observations: ["internal/refunds/service.go reads the merchant from two different context keys"],
            changed_files: ["internal/idempotency/store.go", "db/migrations/0042_idempotency_keys.sql", "internal/idempotency/store_test.go"],
          }),
        ],
      },
      {
        lenses: {
          correctness: [
            f("internal/idempotency/store.go", 66, "minor", "for i := 0; i < 50; i++ {", "The waiting request polls every 20 ms with no context check between polls", "Select on ctx.Done() inside the poll loop"),
          ],
          security: { findings: [], coverage_notes: "Rechecked the merchant scoping: every query path now filters by merchant_id from the authenticated principal." },
        },
        judge: {
          pass: true,
          scores: sc(0.93, 0.9, 0.88, 0.82, 0.86),
          must_fix: [],
          deferred: [
            { what: "Body hash over raw bytes means a retry with reordered JSON keys returns 422", why: "Every client SDK retries byte-identical bodies; canonical JSON is a separate API decision" },
            { what: "Cached response bodies include card last4 in plaintext - PCI scope unclear", why: "Needs a compliance call from a human, not a bigger diff" },
            { what: "Waiting request polls with no context check between polls", why: "Bounded to one second total; worth a follow-up, not a blocker" },
          ],
          dropped: [],
          recheck_lenses: [],
          rationale: "Both cycle-0 fixes landed as asked and the re-reviewed lenses raised one minor item. Pass.",
        },
      },
    ],
    verify: [
      {
        result: {
          passed: true,
          doctor_ok: true,
          verdicts: [
            proven(criteria[0], "Second POST returned 201 with the same refund id re_8KQ2; SELECT count(*) on refunds stayed at 1", "verify/replay.txt"),
            proven(criteria[1], "422 {\"error\":\"idempotency_key_reused\"} on a changed amount", "verify/mismatch.txt"),
            proven(criteria[2], "Sweeper dry-run listed the 25h-old key and kept the 23h-old one", "verify/sweeper.txt"),
            proven(criteria[3], "No-header request produced a byte-identical response to main", "verify/no-header.diff"),
          ],
          notes: "Drove the service with docker compose and curl; checked rows directly in Postgres.",
        },
      },
    ],
    pr: { number: 214, branch: "shipit/refund-idempotency-keys" },
  });
}

{
  const criteria = [
    "A failed webhook delivery is retried with exponential backoff starting at 30 s and capped at 1 h",
    "Each retry delay includes full jitter so deliveries to one endpoint do not synchronize",
    "After the 8th failed attempt the delivery moves to the dead-letter state and is not retried",
    "Attempt count and next_attempt_at survive a service restart",
  ];
  RUNS.push({
    id: "20261112-143010",
    repo: "payments-api",
    task: "Retry failed webhook deliveries with exponential backoff and jitter, dead-lettering after 8 attempts",
    gate: PAY_GATE,
    tokens: 2086415,
    setup: {
      baseline_passed: true,
      baseline_failures: [],
      baseline_log: `${RUN_ROOT}/20261112-143010/gates/00-baseline.log`,
      size: "standard",
      size_reason: "Scheduler change plus a migration and a new terminal state.",
      repo_notes: "Webhook worker lives in internal/webhooks; it polls deliveries every 5 s.",
      compile_scope_command: "go vet ./...",
    },
    locate: {
      symbols: {
        files: [
          { path: "internal/webhooks/worker.go", why: "Poll loop that picks due deliveries" },
          { path: "internal/webhooks/delivery.go", why: "Delivery state machine" },
        ],
        entrypoints: ["webhooks.Worker.Run"],
        tests: ["internal/webhooks/worker_test.go"],
        gaps: [],
      },
      surface: {
        files: [{ path: "db/migrations", why: "deliveries table needs attempt_count and next_attempt_at" }],
        entrypoints: [],
        tests: [],
        gaps: ["No metric for dead-lettered deliveries"],
      },
      tests: {
        files: [{ path: "internal/webhooks/worker_test.go", why: "Uses a fake clock from internal/clock" }],
        entrypoints: [],
        tests: ["internal/webhooks/worker_test.go", "internal/webhooks/delivery_test.go"],
        gaps: [],
      },
    },
    plan: {
      summary: "Compute next_attempt_at from a capped exponential schedule with full jitter, persist it, and add a dead_letter terminal state.",
      pr_summary: "Failed webhook deliveries now retry on a capped exponential schedule with full jitter and move to dead_letter after the 8th attempt. Retry state is stored on the delivery row, so a restart does not reset it.",
      commit_subject: "Retry webhook deliveries with capped exponential backoff",
      acceptance_criteria: criteria,
      must_not_change: ["Delivery payload signing", "The 5 s poll interval"],
      tasks: [
        { id: "t1", title: "Add a backoff schedule with full jitter", files: ["internal/webhooks/backoff.go", "internal/webhooks/backoff_test.go"], steps: ["delay = rand(0, min(1h, 30s * 2^n))"], verification: "go test ./internal/webhooks/...", consumes: [], produces: ["webhooks.NextDelay"] },
        { id: "t2", title: "Persist attempt_count and next_attempt_at", files: ["db/migrations/0043_delivery_retry.sql", "internal/webhooks/worker.go"], steps: ["Add the columns", "Pick deliveries where next_attempt_at <= now()"], verification: "go test ./internal/webhooks/...", consumes: ["webhooks.NextDelay"], produces: [] },
        { id: "t3", title: "Dead-letter after the 8th failed attempt", files: ["internal/webhooks/delivery.go", "internal/webhooks/delivery_test.go"], steps: ["Add StateDeadLetter", "Stop scheduling once attempt_count reaches 8"], verification: "go test ./internal/webhooks/...", consumes: [], produces: ["webhooks.StateDeadLetter"] },
      ],
      seams: [],
      test_plan: ["Table test of NextDelay bounds", "Fake-clock worker test across 8 failures", "Restart test that reloads state from Postgres"],
      decisions: [{ decision: "Full jitter rather than equal jitter", why: "Lower contention for many deliveries to one endpoint" }],
      open_questions: [],
      standards_skills: [],
      notes: "",
    },
    implement: {
      t1: [ok(impl(["internal/webhooks/backoff.go", "internal/webhooks/backoff_test.go"], "Added NextDelay with a 30 s base, 1 h cap and full jitter, plus a table test of its bounds.", { interfaces_produced: ["webhooks.NextDelay(attempt int, rnd func() float64) time.Duration"] }))],
      t2: [ok(impl(["db/migrations/0043_delivery_retry.sql", "internal/webhooks/worker.go", "internal/webhooks/worker_test.go"], "Stored attempt_count and next_attempt_at on deliveries and changed the poll query to pick only due rows."))],
      t3: [ok(impl(["internal/webhooks/delivery.go", "internal/webhooks/delivery_test.go"], "Added the dead_letter state and stopped scheduling after the 8th failed attempt."))],
    },
    deslop: {
      removed: [{ file: "internal/webhooks/backoff.go", what: "Doc comment repeating the formula already in the code", kind: "comment" }],
      left_alone: [],
      net_lines_delta: -3,
      changed_files: ["internal/webhooks/backoff.go"],
      behavior_preserved: true,
    },
    testDeslop: {
      removed: [],
      kept: [
        { file: "internal/webhooks/backoff_test.go", why: "Bounds table is the only check of the cap" },
        { file: "internal/webhooks/worker_test.go", why: "Fake-clock test is the only end-to-end check of the schedule" },
      ],
      renamed: [],
      observations: [],
      tests_removed: 0,
      changed_files: [],
      gate_still_green: true,
    },
    cycles: [
      {
        lenses: {
          standards: [
            f("internal/webhooks/delivery.go", 77, "minor", "if d.AttemptCount >= 8 {", "Magic number 8 for the attempt limit", "Use a named maxDeliveryAttempts constant"),
          ],
          criteria: { findings: [], coverage_notes: "Each criterion is met: schedule at backoff.go:14, jitter at backoff.go:19, dead-letter at delivery.go:77, persistence via 0043_delivery_retry.sql." },
          correctness: [
            f("internal/webhooks/backoff.go", 19, "unknown", "rand.Float64()", "Jitter uses the global math/rand source, which may be unseeded and identical across pods", "Seed per process or use math/rand/v2"),
            f("internal/webhooks/worker.go", 41, "unknown", "now := time.Now()", "Scheduler reads time.Now directly, which may make the fake-clock tests flaky", "Inject the clock"),
            f("internal/webhooks/delivery.go", 80, "minor", "d.State = StateDeadLetter", "Dead-letter transition emits no metric, so nobody is alerted", "Increment webhook_dead_letter_total"),
          ],
        },
        judge: {
          pass: true,
          scores: sc(0.95, 0.91, 0.9, 0.89, 0.85),
          must_fix: [],
          deferred: [
            { what: "Dead-letter transition emits no metric, so nobody is alerted", why: "Alerting belongs with the on-call runbook change; noted in the PR" },
            { what: "Magic number 8 for the attempt limit", why: "Used once; a constant is nicer but changes nothing" },
          ],
          dropped: [
            { what: "Jitter uses the global math/rand source, which may be unseeded", why: "Factually wrong on Go 1.24: the global source is seeded randomly at startup" },
            { what: "Scheduler reads time.Now directly, may make fake-clock tests flaky", why: "Factually wrong: worker.go:41 is the clock.Clock wrapper; the reviewer read the old constructor" },
          ],
          recheck_lenses: [],
          rationale: "Sound change that meets every criterion. Both unknown findings are refuted by the code itself, so they are dropped with the line that refutes them.",
        },
      },
    ],
    verify: [
      {
        result: {
          passed: true,
          doctor_ok: true,
          verdicts: [
            proven(criteria[0], "Delays for attempts 1-8 stayed within [0, 30s*2^n] and never exceeded 1h", "verify/schedule.csv"),
            proven(criteria[1], "200 deliveries to one endpoint spread across 28 distinct seconds", "verify/jitter.txt"),
            proven(criteria[2], "After 8 failures the row read state=dead_letter and the worker skipped it", "verify/dead-letter.txt"),
            proven(criteria[3], "Restarted the worker mid-schedule; attempt_count resumed at 4", "verify/restart.txt"),
          ],
          notes: "Pointed deliveries at a local endpoint that returns 503.",
        },
      },
    ],
    pr: { number: 219, branch: "shipit/webhook-retry-backoff" },
  });
}

{
  const criteria = [
    "A refund whose amount exceeds the captured amount minus prior refunds is rejected with 422 refund_exceeds_capture",
    "Partial refunds up to the remaining captured amount still succeed",
    "openapi.yaml documents the new 422 response",
  ];
  const t2fail = {
    what: "contract test",
    file: "internal/api/contract_test.go",
    line: 58,
    message: "POST /v1/refunds returned 422, which openapi.yaml does not document for this operation",
    pre_existing: false,
  };
  RUNS.push({
    id: "20261121-102233",
    repo: "payments-api",
    task: "Reject refunds that exceed the remaining captured amount",
    gate: PAY_GATE,
    tokens: 2764102,
    blockedReason: "gate red after task t2 (Return 422 refund_exceeds_capture from the API), 3 attempt(s) - stalled, identical failures twice",
    wip: { landed: true, branch: "shipit/wip/20261121-102233", pr_url: "https://github.com/acme/payments-api/pull/221" },
    setup: {
      baseline_passed: true,
      baseline_failures: [],
      baseline_log: `${RUN_ROOT}/20261121-102233/gates/00-baseline.log`,
      size: "standard",
      size_reason: "Service rule plus an API error code and contract change.",
      repo_notes: "Contract tests compare every handler response against api/openapi.yaml.",
      compile_scope_command: "go vet ./...",
    },
    locate: {
      symbols: {
        files: [{ path: "internal/refunds/service.go", why: "CreateRefund validates amounts" }],
        entrypoints: ["refunds.Service.CreateRefund"],
        tests: ["internal/refunds/service_test.go"],
        gaps: [],
      },
      surface: {
        files: [
          { path: "internal/api/refunds.go", why: "Maps service errors to HTTP codes" },
          { path: "api/openapi.yaml", why: "Contract source of truth" },
        ],
        entrypoints: ["POST /v1/refunds"],
        tests: ["internal/api/contract_test.go"],
        gaps: [],
      },
      tests: {
        files: [{ path: "internal/api/contract_test.go", why: "Fails on any undocumented status code" }],
        entrypoints: [],
        tests: ["internal/api/refunds_test.go", "internal/api/contract_test.go"],
        gaps: [],
      },
    },
    plan: {
      summary: "Check the requested amount against captured minus already-refunded in the service, and map the new error to 422 in the API.",
      pr_summary: "Refunds that would exceed the remaining captured amount are now rejected with 422 refund_exceeds_capture.",
      commit_subject: "Reject refunds exceeding the remaining captured amount",
      acceptance_criteria: criteria,
      must_not_change: ["Refund amounts are still stored in minor units"],
      tasks: [
        { id: "t1", title: "Add the remaining-capture check in the refund service", files: ["internal/refunds/service.go", "internal/refunds/service_test.go"], steps: ["Sum prior refunds in the same transaction", "Return ErrExceedsCapture"], verification: "go test ./internal/refunds/...", consumes: [], produces: ["refunds.ErrExceedsCapture"] },
        { id: "t2", title: "Return 422 refund_exceeds_capture from the API", files: ["internal/api/refunds.go", "api/openapi.yaml", "internal/api/refunds_test.go"], steps: ["Map ErrExceedsCapture to 422", "Document the response"], verification: "go test ./internal/api/...", consumes: ["refunds.ErrExceedsCapture"], produces: [] },
      ],
      seams: [{ seam: "service error -> HTTP status", sides: ["internal/refunds/service.go", "internal/api/refunds.go"] }],
      test_plan: ["Service table test", "Handler test for the 422", "Contract test"],
      decisions: [],
      open_questions: [],
      standards_skills: [],
      notes: "",
    },
    implement: {
      t1: [ok(impl(["internal/refunds/service.go", "internal/refunds/service_test.go"], "Summed prior refunds inside the CreateRefund transaction and returned ErrExceedsCapture when the request would exceed the captured amount.", { interfaces_produced: ["refunds.ErrExceedsCapture"] }))],
      t2: [
        {
          result: impl(["internal/api/refunds.go", "internal/api/refunds_test.go"], "Mapped ErrExceedsCapture to 422 with error code refund_exceeds_capture."),
          gate: {
            failures: [
              { what: "go test", file: "internal/api/refunds_test.go", line: 142, message: "TestCreateRefund_PartialCapture: expected 201, got 422", pre_existing: false },
            ],
          },
        },
        {
          result: impl(["internal/api/refunds.go", "internal/api/refunds_test.go", "api/openapi.yaml"], "Fixed the partial-capture comparison to use the remaining amount and added the 422 to openapi.yaml under the refunds component.", { deviations: ["Added the 422 to the shared Refund component rather than the operation"] }),
          gate: { failures: [t2fail] },
        },
        {
          result: impl(["api/openapi.yaml"], "Moved the 422 response under the operation, but the generated contract fixtures are checked in and were not regenerated.", {
            status: "partial",
            criteria_unmet: ["openapi.yaml documents the new 422 response"],
            deviations: ["Did not regenerate internal/api/testdata/contract.json; the generator needs a Docker image this environment cannot pull"],
          }),
          gate: { failures: [t2fail] },
        },
      ],
    },
  });
}

RUNS.push({
  id: "20261126-093010",
  repo: "payments-api",
  task: "Upgrade the protobuf runtime to 4.x and regenerate the ledger client",
  gate: PAY_GATE,
  tokens: 148930,
  setup: {
    baseline_passed: false,
    baseline_failures: [
      "internal/ledger/reconcile_test.go:211 TestReconcile_Midnight: expected 2 entries, got 1 (fails when the host clock is within 1 h of UTC midnight)",
    ],
    baseline_log: `${RUN_ROOT}/20261126-093010/gates/00-baseline.log`,
    size: "standard",
    size_reason: "Dependency upgrade with regenerated code across three packages.",
    repo_notes: "Baseline must be green before ShipIt changes anything.",
    compile_scope_command: "go vet ./...",
  },
});

{
  const criteria = [
    "POST /v1/charges returns 429 with a Retry-After header once a merchant exceeds 100 requests per second",
    "Limits are per merchant: one merchant at its limit does not slow another",
    "The limit is configurable per merchant through the existing merchant_settings table",
  ];
  RUNS.push({
    id: "20261123-141205",
    repo: "payments-api",
    task: "Add per-merchant rate limits to POST /v1/charges",
    gate: PAY_GATE,
    budget: 4000000,
    tokens: 3962410,
    budgetStop: "stopping before Verify - 37590 tokens left of the 4000000 target",
    wip: { landed: true, branch: "shipit/wip/20261123-141205", pr_url: "https://github.com/acme/payments-api/pull/223" },
    setup: {
      baseline_passed: true,
      baseline_failures: [],
      baseline_log: `${RUN_ROOT}/20261123-141205/gates/00-baseline.log`,
      size: "standard",
      size_reason: "New middleware, a Redis dependency and a settings column.",
      repo_notes: "Redis is already used for session caching in internal/cache.",
      compile_scope_command: "go vet ./...",
    },
    locate: {
      symbols: {
        files: [
          { path: "internal/cache/redis.go", why: "Existing Redis client and key helpers" },
          { path: "internal/merchants/settings.go", why: "merchant_settings accessors" },
        ],
        entrypoints: [],
        tests: [],
        gaps: [],
      },
      surface: {
        files: [{ path: "internal/api/routes.go", why: "POST /v1/charges registration" }],
        entrypoints: ["POST /v1/charges"],
        tests: ["internal/api/contract_test.go"],
        gaps: [],
      },
      tests: {
        files: [{ path: "internal/testutil/redis.go", why: "Testcontainers Redis helper" }],
        entrypoints: [],
        tests: ["internal/api/charges_test.go"],
        gaps: [],
      },
    },
    plan: {
      summary: "Sliding-window limiter in Redis keyed by merchant, with the limit read from merchant_settings.",
      pr_summary: "POST /v1/charges is now rate limited per merchant, with a configurable limit and a Retry-After header on 429.",
      commit_subject: "Rate limit POST /v1/charges per merchant",
      acceptance_criteria: criteria,
      must_not_change: ["Charge creation semantics below the limit"],
      tasks: [
        { id: "t1", title: "Add a Redis sliding-window limiter", files: ["internal/ratelimit/limiter.go", "internal/ratelimit/limiter_test.go"], steps: ["ZADD/ZREMRANGEBYSCORE in one MULTI"], verification: "go test ./internal/ratelimit/...", consumes: [], produces: ["ratelimit.Limiter"] },
        { id: "t2", title: "Apply the limiter to POST /v1/charges", files: ["internal/api/middleware.go", "db/migrations/0044_merchant_rate_limit.sql", "api/openapi.yaml"], steps: ["Read the limit from merchant_settings", "429 with Retry-After"], verification: "go test ./internal/api/...", consumes: ["ratelimit.Limiter"], produces: [] },
      ],
      seams: [],
      test_plan: ["Limiter tests against Testcontainers Redis", "Handler test for 429 and Retry-After"],
      decisions: [{ decision: "Sliding window rather than token bucket", why: "Matches the documented 'per second' contract exactly" }],
      open_questions: [],
      standards_skills: [],
      notes: "",
    },
    implement: {
      t1: [ok(impl(["internal/ratelimit/limiter.go", "internal/ratelimit/limiter_test.go"], "Added a sliding-window limiter on Redis sorted sets.", { interfaces_produced: ["ratelimit.Limiter.Allow(ctx, key string, limit int) (bool, time.Duration, error)"] }))],
      t2: [ok(impl(["internal/api/middleware.go", "internal/api/routes.go", "db/migrations/0044_merchant_rate_limit.sql", "api/openapi.yaml", "internal/api/charges_test.go"], "Applied the limiter to POST /v1/charges with a per-merchant limit from merchant_settings and a 429 with Retry-After."))],
    },
    deslop: {
      removed: [{ file: "internal/ratelimit/limiter.go", what: "Interface with a single implementation and no second caller", kind: "over-engineering" }],
      left_alone: [],
      net_lines_delta: -12,
      changed_files: ["internal/ratelimit/limiter.go"],
      behavior_preserved: true,
    },
    testDeslop: {
      removed: [],
      kept: [{ file: "internal/ratelimit/limiter_test.go", why: "Window-edge test is the only check of the boundary" }],
      renamed: [],
      observations: [],
      tests_removed: 0,
      changed_files: [],
      gate_still_green: true,
    },
    cycles: [
      {
        lenses: {
          standards: [],
          criteria: [],
          correctness: [
            f("internal/ratelimit/limiter.go", 38, "major", "member := strconv.FormatInt(now.UnixNano(), 10)", "Two requests in the same nanosecond collapse into one sorted-set member and are counted once", "Append a random suffix to the member"),
          ],
          security: [
            f("internal/api/middleware.go", 117, "major", "if err != nil { next.ServeHTTP(w, r); return }", "A Redis outage fails open, removing the limit entirely", "Fail closed with 503, or fall back to an in-process limiter"),
            f("internal/api/middleware.go", 102, "minor", "key := \"rl:\" + r.Header.Get(\"X-Merchant-Id\")", "Key built from a client header rather than the authenticated principal", "Use the merchant from the auth context"),
          ],
        },
        judge: {
          pass: false,
          scores: sc(0.8, 0.66, 0.84, 0.86, 0.78),
          must_fix: [
            { file: "internal/ratelimit/limiter.go", change: "Make sorted-set members unique per request", why: "Bursts are under-counted exactly when the limit matters", raised_by: ["correctness"] },
            { file: "internal/api/middleware.go", change: "Key the limiter on the authenticated merchant, not a client header", why: "A client can spread load across invented merchant ids", raised_by: ["security"] },
          ],
          deferred: [
            { what: "A Redis outage fails open, removing the limit entirely", why: "Fail-open matches the existing cache policy; changing it needs an availability decision" },
          ],
          dropped: [],
          recheck_lenses: ["correctness", "security"],
          rationale: "Two real defects in the counting and the key. The fail-open policy is a product decision and is deferred.",
        },
        fix: [
          ok({
            resolutions: [
              { item: "Make sorted-set members unique per request", action: "fixed", detail: "Member is now nanos plus a random 8-byte suffix.", evidence: "limiter.go:38; TestBurstSameInstant" },
              { item: "Key the limiter on the authenticated merchant", action: "fixed", detail: "Key reads auth.MerchantFrom(ctx).", evidence: "middleware.go:102" },
            ],
            out_of_scope_observations: [],
            changed_files: ["internal/ratelimit/limiter.go", "internal/api/middleware.go"],
          }),
        ],
      },
      {
        lenses: {
          correctness: { findings: [], coverage_notes: "Members are unique; burst test passes." },
          security: { findings: [], coverage_notes: "Key now comes from the authenticated principal." },
        },
        judge: {
          pass: true,
          scores: sc(0.92, 0.88, 0.86, 0.87, 0.82),
          must_fix: [],
          deferred: [
            { what: "A Redis outage fails open, removing the limit entirely", why: "Fail-open matches the existing cache policy; changing it needs an availability decision" },
          ],
          dropped: [],
          recheck_lenses: [],
          rationale: "Both fixes landed. Pass.",
        },
      },
    ],
    verify: [],
  });
}

/* ---------- acme/web-console ----------------------------------------- */

{
  const criteria = [
    "The invoices table has an Export CSV button that downloads the rows matching the current filters",
    "Amounts are exported in major units with two decimals and the invoice currency code",
    "Exports over 10,000 rows show a message instead of freezing the tab",
  ];
  RUNS.push({
    id: "20261106-160455",
    legacy: true, // written before nodes.jsonl, counts and tokens_total existed
    repo: "web-console",
    task: "Add CSV export to the invoices table",
    gate: WEB_GATE,
    missingArtifacts: ["implement-t1-a1"],
    setup: {
      baseline_passed: true,
      baseline_failures: [],
      baseline_log: `${RUN_ROOT}/20261106-160455/gates/00-baseline.log`,
      size: "standard",
      size_reason: "New component and a utility, one screen.",
      repo_notes: "React 19 + Vite. Tables use the shared DataTable in src/components/table.",
      compile_scope_command: "npx tsc --noEmit",
    },
    locate: {
      symbols: { files: [{ path: "src/features/invoices/InvoicesTable.tsx", why: "Screen to extend" }], entrypoints: [], tests: [], gaps: [] },
      surface: { files: [{ path: "src/features/invoices/useInvoices.ts", why: "Holds the current filters" }], entrypoints: [], tests: [], gaps: [] },
      tests: { files: [{ path: "src/features/invoices/InvoicesTable.test.tsx", why: "Testing Library tests" }], entrypoints: [], tests: [], gaps: [] },
    },
    plan: {
      summary: "Serialize the filtered rows to CSV in the browser and trigger a download, with a row limit.",
      pr_summary: "Adds an Export CSV button to the invoices table. It exports the rows matching the current filters, with amounts in major units.",
      commit_subject: "Add CSV export to the invoices table",
      acceptance_criteria: criteria,
      must_not_change: ["Existing table sorting and pagination"],
      tasks: [
        { id: "t1", title: "Add a toCsv utility", files: ["src/lib/csv.ts", "src/lib/csv.test.ts"], steps: ["RFC 4180 quoting"], verification: "npm test -- csv", consumes: [], produces: ["toCsv"] },
        { id: "t2", title: "Add the Export CSV button", files: ["src/features/invoices/ExportCsvButton.tsx", "src/features/invoices/InvoicesTable.tsx"], steps: ["Use the filtered rows", "Guard at 10,000 rows"], verification: "npm test -- invoices", consumes: ["toCsv"], produces: [] },
      ],
      seams: [],
      test_plan: ["Unit test quoting", "Component test for the guard"],
      decisions: [{ decision: "Client-side export", why: "Filtered rows are already in memory; no new endpoint" }],
      open_questions: [],
      standards_skills: [],
      notes: "",
    },
    implement: {
      t1: [{ ...ok(impl(["src/lib/csv.ts", "src/lib/csv.test.ts"], "Added toCsv with RFC 4180 quoting.")), missingArtifact: true }],
      t2: [ok(impl(["src/features/invoices/ExportCsvButton.tsx", "src/features/invoices/InvoicesTable.tsx", "src/features/invoices/InvoicesTable.test.tsx"], "Added the Export CSV button using the filtered rows, with a 10,000-row guard message."))],
    },
    legacyGates: true,
    deslop: {
      removed: [{ file: "src/features/invoices/ExportCsvButton.tsx", what: "useCallback around a handler passed to a native button", kind: "over-engineering" }],
      left_alone: [],
      net_lines_delta: -4,
      changed_files: ["src/features/invoices/ExportCsvButton.tsx"],
      behavior_preserved: true,
    },
    cycles: [
      {
        lenses: {
          standards: [f("src/features/invoices/ExportCsvButton.tsx", 9, "minor", "export default function", "Default export where the feature folder uses named exports", "Use a named export")],
          criteria: [],
          correctness: [f("src/lib/csv.ts", 22, "minor", "String(v)", "Values starting with = are exported raw, a CSV injection vector in spreadsheet apps", "Prefix a single quote on cells starting with = + - @")],
        },
        judge: {
          pass: true,
          scores: sc(0.92, 0.84, 0.88, 0.9, 0.78),
          must_fix: [],
          deferred: [{ what: "Values starting with = are exported raw, a CSV injection vector", why: "Invoice fields are server-validated; a shared hardening change is tracked separately" }],
          dropped: [],
          recheck_lenses: [],
          rationale: "Meets all three criteria. The injection note is real but low risk for this data; deferred so it reaches the reviewer.",
        },
      },
    ],
    verify: [
      {
        result: {
          passed: true,
          doctor_ok: true,
          verdicts: [
            proven(criteria[0], "Filtered to status=overdue; the CSV held the same 37 rows", "verify/export.csv"),
            proven(criteria[1], "1999 minor units exported as 19.99,EUR", "verify/export.csv"),
            proven(criteria[2], "With 12,000 mocked rows the button showed the limit message", "verify/limit.png"),
          ],
          notes: "Drove the dev server with Playwright.",
        },
      },
    ],
    pr: { number: 88, branch: "shipit/invoices-csv-export" },
  });
}

{
  const criteria = [
    "A warning dialog appears 120 seconds before the session expires",
    "Choosing Stay signed in refreshes the session without a page reload",
    "If the user does nothing, they are signed out at expiry and sent to /login?reason=expired",
    "The countdown is announced to screen readers once, not every second",
  ];
  RUNS.push({
    id: "20261117-111840",
    repo: "web-console",
    task: "Warn users two minutes before their session expires and let them stay signed in",
    gate: WEB_GATE,
    budget: 8000000,
    tokens: 5931207,
    setup: {
      baseline_passed: true,
      baseline_failures: [],
      baseline_log: `${RUN_ROOT}/20261117-111840/gates/00-baseline.log`,
      size: "standard",
      size_reason: "Touches the auth provider, a new dialog and the router guard.",
      repo_notes: "Auth state lives in src/auth/AuthProvider.tsx; tokens refresh through /api/session/refresh.",
      compile_scope_command: "npx tsc --noEmit",
    },
    locate: {
      symbols: {
        files: [
          { path: "src/auth/AuthProvider.tsx", why: "Owns the session and its expiry" },
          { path: "src/auth/session.ts", why: "Parses the session response" },
        ],
        entrypoints: ["AuthProvider"],
        tests: ["src/auth/AuthProvider.test.tsx"],
        gaps: [],
      },
      surface: {
        files: [
          { path: "src/router/guards.tsx", why: "Redirects to /login" },
          { path: "src/components/dialog/Dialog.tsx", why: "Shared accessible dialog" },
        ],
        entrypoints: ["/login"],
        tests: [],
        gaps: ["No existing live-region helper"],
      },
      tests: {
        files: [{ path: "e2e/auth.spec.ts", why: "Playwright login flow" }],
        entrypoints: [],
        tests: ["src/auth/AuthProvider.test.tsx", "e2e/auth.spec.ts"],
        gaps: [],
      },
    },
    plan: {
      summary: "Schedule a warning from the session's expiry, show a dialog with a countdown, refresh on Stay signed in, sign out at expiry.",
      pr_summary: "Users now get a warning dialog two minutes before their session expires. They can stay signed in without losing their place; otherwise they are signed out at expiry with a clear reason on the login page.",
      commit_subject: "Warn before session expiry and allow staying signed in",
      acceptance_criteria: criteria,
      must_not_change: ["The refresh token is never readable from JavaScript", "Login and logout flows"],
      tasks: [
        { id: "t1", title: "Expose expiresAt from AuthProvider", files: ["src/auth/AuthProvider.tsx", "src/auth/session.ts"], steps: ["Compute expiresAt from the session response"], verification: "npm test -- auth", consumes: [], produces: ["useSession().expiresAt"] },
        { id: "t2", title: "Add the SessionExpiryDialog with a countdown", files: ["src/auth/SessionExpiryDialog.tsx", "src/auth/SessionExpiryDialog.test.tsx"], steps: ["Open at expiresAt - 120 s", "Announce once via a polite live region"], verification: "npm test -- SessionExpiry", consumes: ["useSession().expiresAt"], produces: ["SessionExpiryDialog"] },
        { id: "t3", title: "Sign out at expiry and redirect with a reason", files: ["src/router/guards.tsx", "src/pages/Login.tsx"], steps: ["Redirect to /login?reason=expired", "Show the reason banner"], verification: "npm run e2e -- auth", consumes: ["SessionExpiryDialog"], produces: [] },
      ],
      seams: [{ seam: "AuthProvider -> dialog timer", sides: ["src/auth/AuthProvider.tsx", "src/auth/SessionExpiryDialog.tsx"] }],
      test_plan: ["Fake timers for the 120 s threshold", "Playwright e2e with a 3-minute test session"],
      decisions: [{ decision: "Timer lives in the dialog, not the provider", why: "Unmounting the dialog cancels it without provider changes" }],
      open_questions: [],
      standards_skills: [],
      notes: "",
    },
    implement: {
      t1: [ok(impl(["src/auth/AuthProvider.tsx", "src/auth/session.ts", "src/auth/AuthProvider.test.tsx"], "Exposed expiresAt from useSession, computed from the session response's expires_in.", { interfaces_produced: ["useSession(): { expiresAt: number | null; refresh(): Promise<void> }"] }))],
      t2: [ok(impl(["src/auth/SessionExpiryDialog.tsx", "src/auth/SessionExpiryDialog.test.tsx", "src/App.tsx"], "Added SessionExpiryDialog: opens 120 s before expiresAt, shows a countdown, and refreshes on Stay signed in."))],
      t3: [ok(impl(["src/router/guards.tsx", "src/pages/Login.tsx", "e2e/auth.spec.ts"], "Signed out at expiry with a redirect to /login?reason=expired and a reason banner on the login page."))],
    },
    deslop: {
      removed: [
        { file: "src/auth/SessionExpiryDialog.tsx", what: "useMemo around a constant string", kind: "over-engineering" },
        { file: "src/auth/SessionExpiryDialog.tsx", what: "Console.log left in the countdown effect", kind: "debug" },
        { file: "src/auth/AuthProvider.tsx", what: "try/catch that rethrew the same error", kind: "defensive" },
        { file: "src/pages/Login.tsx", what: "Commented-out banner variant", kind: "dead-code" },
      ],
      left_alone: [{ file: "src/router/guards.tsx", why: "The nested ternary matches the other guards in the file" }],
      net_lines_delta: -17,
      changed_files: ["src/auth/SessionExpiryDialog.tsx", "src/auth/AuthProvider.tsx", "src/pages/Login.tsx"],
      behavior_preserved: true,
    },
    testDeslop: {
      removed: [
        { file: "src/auth/SessionExpiryDialog.test.tsx", test: "renders without crashing", why: "Every other test in the file renders the dialog", level: "unit" },
        { file: "src/auth/SessionExpiryDialog.test.tsx", test: "matches snapshot", why: "Snapshot of static markup; breaks on any copy change and proves nothing", level: "unit" },
      ],
      kept: [
        { file: "e2e/auth.spec.ts", why: "Only test that drives the real refresh endpoint" },
        { file: "src/auth/SessionExpiryDialog.test.tsx", why: "Fake-timer test pins the 120 s threshold" },
      ],
      renamed: [],
      observations: [],
      tests_removed: 2,
      changed_files: ["src/auth/SessionExpiryDialog.test.tsx"],
      gate_still_green: true,
    },
    cycles: [
      {
        lenses: {
          standards: [
            f("src/auth/SessionExpiryDialog.tsx", 31, "minor", "setInterval(() => setLeft(l => l - 1), 1000)", "Countdown keeps its own counter instead of deriving from expiresAt, so it drifts in background tabs", "Derive remaining seconds from expiresAt - Date.now() each tick"),
          ],
          criteria: [
            f("src/auth/SessionExpiryDialog.tsx", 44, "blocker", "<span aria-live=\"polite\">{left}s</span>", "The live region contains the ticking number, so screen readers announce every second - criterion 4 is unmet", "Announce once on open; keep the visible countdown outside the live region"),
          ],
          correctness: [
            f("src/auth/AuthProvider.tsx", 58, "major", "refresh().then(setSession)", "Two tabs choosing Stay signed in race two refreshes; the second uses a rotated refresh token and signs both tabs out", "Coordinate refreshes across tabs with a BroadcastChannel lock"),
            f("src/auth/SessionExpiryDialog.tsx", 27, "major", "const warnAt = expiresAt - 120_000", "A session shorter than 120 s opens the dialog immediately with a negative countdown", "Clamp to zero and skip the dialog when the session is already inside the window"),
          ],
          security: [
            f("src/auth/session.ts", 15, "minor", "localStorage.setItem('session_expires_at', ...)", "Expiry timestamp written to localStorage is readable by any script on the origin", "Keep it in memory; it is re-derived on load"),
          ],
        },
        judge: {
          pass: false,
          scores: sc(0.7, 0.62, 0.84, 0.81, 0.76),
          must_fix: [
            { file: "src/auth/SessionExpiryDialog.tsx", change: "Announce the warning once and keep the ticking countdown outside the live region", why: "Criterion 4 is unmet as written", raised_by: ["criteria"] },
            { file: "src/auth/AuthProvider.tsx", change: "Serialize refreshes across tabs with a BroadcastChannel lock", why: "Two tabs signing each other out is worse than no warning at all", raised_by: ["correctness"] },
            { file: "src/auth/SessionExpiryDialog.tsx", change: "Clamp the warning time and skip the dialog inside the window", why: "Negative countdown on short sessions", raised_by: ["correctness", "standards"] },
          ],
          deferred: [
            { what: "Expiry timestamp written to localStorage is readable by any script", why: "Not a secret, but worth removing; low risk" },
          ],
          dropped: [],
          recheck_lenses: ["criteria", "correctness", "security"],
          rationale: "One unmet criterion and two real correctness defects. All three are confined to the dialog and the provider.",
        },
        fix: [
          {
            result: {
              resolutions: [
                { item: "Announce the warning once", action: "fixed", detail: "Live region now announces 'Your session expires in 2 minutes' once on open.", evidence: "SessionExpiryDialog.tsx:40-52" },
                { item: "Serialize refreshes across tabs", action: "fixed", detail: "Added a BroadcastChannel-backed lock.", evidence: "src/auth/refreshLock.ts" },
                { item: "Clamp the warning time", action: "fixed", detail: "Math.max(0, ...) and skip when already inside the window.", evidence: "SessionExpiryDialog.tsx:27" },
              ],
              out_of_scope_observations: [],
              changed_files: ["src/auth/SessionExpiryDialog.tsx", "src/auth/AuthProvider.tsx", "src/auth/refreshLock.ts"],
            },
            gate: {
              failures: [
                { what: "tsc", file: "src/auth/refreshLock.ts", line: 18, message: "TS2345: Argument of type 'MessageEvent<unknown>' is not assignable to parameter of type 'LockMessage'", pre_existing: false },
              ],
            },
          },
          ok({
            resolutions: [
              { item: "Announce the warning once", action: "fixed", detail: "Unchanged from attempt 1.", evidence: "SessionExpiryDialog.tsx:40-52" },
              { item: "Serialize refreshes across tabs", action: "fixed", detail: "Typed the channel messages with a parse guard.", evidence: "refreshLock.ts:12-24" },
              { item: "Clamp the warning time", action: "fixed", detail: "Unchanged from attempt 1.", evidence: "SessionExpiryDialog.tsx:27" },
            ],
            out_of_scope_observations: [],
            changed_files: ["src/auth/refreshLock.ts"],
          }),
        ],
      },
      {
        lenses: {
          criteria: { findings: [], coverage_notes: "Criterion 4 now met: the live region text is static and set once on open." },
          correctness: [
            f("src/auth/refreshLock.ts", 31, "major", "channel.onmessage = handle", "The BroadcastChannel is never closed when the provider unmounts, leaking a listener per remount in tests and in StrictMode", "Close the channel in the effect cleanup"),
          ],
          security: { findings: [], coverage_notes: "Lock messages carry no token material." },
        },
        judge: {
          pass: false,
          scores: sc(0.9, 0.78, 0.86, 0.8, 0.8),
          must_fix: [
            { file: "src/auth/refreshLock.ts", change: "Close the BroadcastChannel in the effect cleanup", why: "Leaks a listener per remount and double-handles messages under StrictMode", raised_by: ["correctness"] },
          ],
          deferred: [
            { what: "Expiry timestamp written to localStorage is readable by any script", why: "Not a secret, but worth removing; low risk" },
          ],
          dropped: [],
          recheck_lenses: ["correctness"],
          rationale: "Cycle 0's three fixes landed. The re-review found one new leak introduced by the lock itself.",
        },
        fix: [
          ok({
            resolutions: [{ item: "Close the BroadcastChannel in the effect cleanup", action: "fixed", detail: "Cleanup now closes the channel.", evidence: "refreshLock.ts:38" }],
            out_of_scope_observations: [],
            changed_files: ["src/auth/refreshLock.ts"],
          }),
        ],
      },
      {
        lenses: {
          correctness: { findings: [], coverage_notes: "Channel lifecycle now matches the provider's mount lifecycle." },
        },
        judge: {
          pass: true,
          scores: sc(0.94, 0.9, 0.87, 0.82, 0.84),
          must_fix: [],
          deferred: [
            { what: "Expiry timestamp written to localStorage is readable by any script", why: "Not a secret, but worth removing; low risk" },
          ],
          dropped: [],
          recheck_lenses: [],
          rationale: "The leak fix landed as asked. Pass.",
        },
      },
    ],
    verify: [
      {
        result: {
          passed: false,
          doctor_ok: true,
          verdicts: [
            { criterion: criteria[0], verdict: "refuted", evidence_file: "verify/warning-timing.txt", observed: "With a 180 s test session the dialog opened at 60 s remaining, not 120 s" },
            proven(criteria[1], "Stay signed in issued one POST /api/session/refresh; URL and form state unchanged", "verify/refresh.har"),
            proven(criteria[2], "Idle until expiry landed on /login?reason=expired with the banner", "verify/expired.png"),
            proven(criteria[3], "VoiceOver transcript shows one announcement", "verify/sr-transcript.txt"),
          ],
          notes: "The server returns expires_in in seconds; session.ts treats it as minutes-since-issue when the issued_at header is present.",
        },
        fix: [
          ok({
            resolutions: [{ item: "Dialog opens at 60 s instead of 120 s", action: "fixed", detail: "session.ts now derives expiresAt from issued_at + expires_in * 1000 in every branch.", evidence: "session.ts:22-29; new unit test with issued_at present" }],
            out_of_scope_observations: [],
            changed_files: ["src/auth/session.ts", "src/auth/AuthProvider.test.tsx"],
          }),
        ],
      },
      {
        result: {
          passed: true,
          doctor_ok: true,
          verdicts: [
            proven(criteria[0], "Dialog opened at 120 s remaining on three runs", "verify/warning-timing.txt"),
            proven(criteria[1], "Stay signed in issued one POST /api/session/refresh; URL and form state unchanged", "verify/refresh.har"),
            proven(criteria[2], "Idle until expiry landed on /login?reason=expired with the banner", "verify/expired.png"),
            proven(criteria[3], "VoiceOver transcript shows one announcement", "verify/sr-transcript.txt"),
          ],
          notes: "Rebuilt and re-drove every criterion after the fix.",
        },
      },
    ],
    pr: { number: 93, branch: "shipit/session-expiry-warning" },
  });
}

{
  const criteria = [
    "Cmd+K (Ctrl+K on Windows and Linux) opens the command palette from any page",
    "Arrow keys move the selection and Enter runs the selected command",
    "Shortcuts are ignored while focus is in a text input",
  ];
  RUNS.push({
    id: "20261129-224512",
    repo: "web-console",
    task: "Add keyboard shortcuts to the command palette",
    gate: WEB_GATE,
    setup: {
      baseline_passed: true,
      baseline_failures: [],
      baseline_log: `${RUN_ROOT}/20261129-224512/gates/00-baseline.log`,
      size: "standard",
      size_reason: "Global key handler plus palette navigation.",
      repo_notes: "Command palette in src/features/palette.",
      compile_scope_command: "npx tsc --noEmit",
    },
    locate: {
      symbols: { files: [{ path: "src/features/palette/CommandPalette.tsx", why: "Palette component" }], entrypoints: [], tests: [], gaps: [] },
      surface: { files: [{ path: "src/App.tsx", why: "Where a global listener would mount" }], entrypoints: [], tests: [], gaps: [] },
      tests: { files: [{ path: "src/features/palette/CommandPalette.test.tsx", why: "Existing tests" }], entrypoints: [], tests: [], gaps: [] },
    },
    plan: {
      summary: "Add a global shortcut hook and roving selection inside the palette.",
      pr_summary: "The command palette now opens with Cmd+K or Ctrl+K and is fully keyboard driven.",
      commit_subject: "Add keyboard shortcuts to the command palette",
      acceptance_criteria: criteria,
      must_not_change: ["Mouse behaviour of the palette"],
      tasks: [
        { id: "t1", title: "Add a useHotkey hook that skips text inputs", files: ["src/lib/useHotkey.ts", "src/lib/useHotkey.test.ts"], steps: [], verification: "npm test -- useHotkey", consumes: [], produces: ["useHotkey"] },
        { id: "t2", title: "Keyboard navigation inside the palette", files: ["src/features/palette/CommandPalette.tsx"], steps: [], verification: "npm test -- palette", consumes: ["useHotkey"], produces: [] },
      ],
      seams: [],
      test_plan: ["Hook unit tests", "Palette component tests"],
      decisions: [],
      open_questions: [],
      standards_skills: [],
      notes: "",
    },
    implement: {
      t1: [ok(impl(["src/lib/useHotkey.ts", "src/lib/useHotkey.test.ts"], "Added useHotkey that ignores events from inputs, textareas and contenteditable."))],
      t2: [ok(impl(["src/features/palette/CommandPalette.tsx", "src/features/palette/CommandPalette.test.tsx", "src/App.tsx"], "Added arrow-key selection, Enter to run and the Cmd/Ctrl+K opener."))],
    },
    deslop: {
      removed: [{ file: "src/lib/useHotkey.ts", what: "Unused options parameter", kind: "dead-code" }],
      left_alone: [],
      net_lines_delta: -5,
      changed_files: ["src/lib/useHotkey.ts"],
      behavior_preserved: true,
    },
    testDeslop: {
      removed: [],
      kept: [{ file: "src/lib/useHotkey.test.ts", why: "Covers the input-focus exclusion" }],
      renamed: [],
      observations: [],
      tests_removed: 0,
      changed_files: [],
      gate_still_green: true,
    },
    cycles: [
      {
        running: ["criteria", "correctness"],
        lenses: {
          standards: [f("src/lib/useHotkey.ts", 8, "minor", "navigator.platform", "navigator.platform is deprecated", "Use navigator.userAgentData with a fallback")],
          criteria: [],
          correctness: [],
        },
      },
    ],
  });
}

/* ---------- acme/search-indexer -------------------------------------- */

{
  const criteria = [
    "Embedding writes are flushed in batches of up to 256 vectors or every 200 ms, whichever comes first",
    "A crash between flushes loses no acknowledged documents",
    "Indexing throughput on the bench corpus improves by at least 2x",
  ];
  RUNS.push({
    id: "20261108-084700",
    repo: "search-indexer",
    task: "Batch embedding writes to cut vector-store round-trips",
    gate: IDX_GATE,
    tokens: 1684330,
    gateSecs: [140, 300],
    setup: {
      baseline_passed: true,
      baseline_failures: [],
      baseline_log: `${RUN_ROOT}/20261108-084700/gates/00-baseline.log`,
      size: "standard",
      size_reason: "New batching writer behind an existing trait.",
      repo_notes: "Rust workspace: crates/indexer, crates/vector-store, crates/bench.",
      compile_scope_command: "cargo check --workspace --all-targets",
    },
    locate: {
      symbols: { files: [{ path: "crates/indexer/src/pipeline.rs", why: "Calls VectorStore::upsert once per document" }, { path: "crates/vector-store/src/lib.rs", why: "VectorStore trait" }], entrypoints: ["Pipeline::run"], tests: [], gaps: [] },
      surface: { files: [{ path: "crates/indexer/src/config.rs", why: "Batch size and flush interval belong here" }], entrypoints: [], tests: [], gaps: [] },
      tests: { files: [{ path: "crates/indexer/tests/pipeline.rs", why: "Integration test with an in-memory store" }, { path: "crates/bench/benches/index.rs", why: "Criterion bench" }], entrypoints: [], tests: ["crates/indexer/tests/pipeline.rs"], gaps: [] },
    },
    plan: {
      summary: "Wrap the store in a BatchWriter that flushes on size or time, and only acknowledge documents after their batch is durable.",
      pr_summary: "Embedding writes now go to the vector store in batches of up to 256, cutting round-trips and more than doubling indexing throughput on the bench corpus.",
      commit_subject: "Batch embedding writes to the vector store",
      acceptance_criteria: criteria,
      must_not_change: ["The VectorStore trait signature"],
      tasks: [
        { id: "t1", title: "Add BatchWriter with size and time flush", files: ["crates/indexer/src/batch.rs"], steps: ["tokio::select! on size and interval"], verification: "cargo test -p indexer", consumes: [], produces: ["BatchWriter"] },
        { id: "t2", title: "Acknowledge documents only after their batch flushes", files: ["crates/indexer/src/pipeline.rs", "crates/indexer/tests/pipeline.rs"], steps: ["Return a flush future per document"], verification: "cargo test -p indexer", consumes: ["BatchWriter"], produces: [] },
      ],
      seams: [],
      test_plan: ["Unit tests for both flush triggers", "Crash test that drops the writer mid-batch", "Bench before and after"],
      decisions: [{ decision: "256 and 200 ms defaults", why: "Matches the vector store's documented sweet spot" }],
      open_questions: [],
      standards_skills: [],
      notes: "",
    },
    implement: {
      t1: [ok(impl(["crates/indexer/src/batch.rs", "crates/indexer/src/lib.rs", "crates/indexer/src/config.rs"], "Added BatchWriter that flushes at 256 vectors or 200 ms.", { interfaces_produced: ["BatchWriter::push(&self, v: Embedding) -> FlushTicket"] }))],
      t2: [ok(impl(["crates/indexer/src/pipeline.rs", "crates/indexer/tests/pipeline.rs"], "Acknowledged each document only after its FlushTicket resolves; added a crash test."))],
    },
    deslop: {
      removed: [
        { file: "crates/indexer/src/batch.rs", what: "Clone of an Arc that was already moved", kind: "redundant" },
        { file: "crates/indexer/src/batch.rs", what: "Comment describing tokio::select!", kind: "comment" },
      ],
      left_alone: [],
      net_lines_delta: -6,
      changed_files: ["crates/indexer/src/batch.rs"],
      behavior_preserved: true,
    },
    testDeslop: {
      removed: [],
      kept: [{ file: "crates/indexer/tests/pipeline.rs", why: "Crash test is the only proof of criterion 2" }],
      renamed: [],
      observations: [],
      tests_removed: 0,
      changed_files: [],
      gate_still_green: true,
    },
    cycles: [
      {
        lenses: {
          standards: [f("crates/indexer/src/batch.rs", 44, "minor", ".unwrap()", "unwrap on a channel send in library code", "Map to IndexerError::WriterClosed")],
          criteria: [],
          correctness: [f("crates/indexer/src/batch.rs", 61, "minor", "Vec::with_capacity(256)", "Capacity hard-coded instead of read from config", "Use config.batch_size")],
        },
        judge: {
          pass: true,
          scores: sc(0.96, 0.92, 0.91, 0.9, 0.88),
          must_fix: [],
          deferred: [{ what: "unwrap on a channel send in library code", why: "The receiver outlives every sender by construction; a typed error is a follow-up" }],
          dropped: [],
          recheck_lenses: [],
          rationale: "Clean change. Two minor notes, neither changes behaviour.",
        },
      },
    ],
    verify: [
      {
        result: {
          passed: true,
          doctor_ok: true,
          verdicts: [
            proven(criteria[0], "Store saw 39 upserts of <=256 for 10,000 docs; the tail flushed at 200 ms", "verify/flush-trace.txt"),
            proven(criteria[1], "Killed the indexer mid-batch; every acknowledged doc was present after restart", "verify/crash.txt"),
            proven(criteria[2], "Bench: 1,840 docs/s before, 4,410 docs/s after (2.4x)", "verify/bench.txt"),
          ],
          notes: "Ran against the local Qdrant container.",
        },
      },
    ],
    pr: { number: 342, branch: "shipit/batch-embedding-writes" },
  });
}

RUNS.push({
  id: "20261119-201512",
  repo: "search-indexer",
  task: "Fix stale shard metadata after a reindex",
  gate: IDX_GATE,
  tokens: 412560,
  setup: {
    baseline_passed: true,
    baseline_failures: [],
    baseline_log: `${RUN_ROOT}/20261119-201512/gates/00-baseline.log`,
    size: "standard",
    size_reason: "Touches alias resolution and the metadata cache.",
    repo_notes: "Shard metadata is cached in crates/indexer/src/meta_cache.rs.",
    compile_scope_command: "cargo check --workspace --all-targets",
  },
  locate: {
    symbols: { files: [{ path: "crates/indexer/src/meta_cache.rs", why: "Cache with no invalidation on reindex" }], entrypoints: [], tests: [], gaps: [] },
    surface: { files: [{ path: "crates/indexer/src/reindex.rs", why: "Swaps aliases at the end of a reindex" }], entrypoints: ["indexer reindex"], tests: [], gaps: [] },
    tests: { files: [], entrypoints: [], tests: [], gaps: ["No test covers alias swaps"] },
  },
  plan: {
    summary: "Invalidate cached shard metadata when reindex swaps an alias.",
    pr_summary: "",
    commit_subject: "Invalidate shard metadata on alias swap",
    acceptance_criteria: [
      "After a reindex, queries see the new index's shard count within 1 s",
      "No query fails during the alias swap",
    ],
    must_not_change: ["Alias swap stays atomic"],
    tasks: [],
    seams: [],
    test_plan: [],
    decisions: [],
    open_questions: [
      "Aliases can point at both the old and the new index during a dual-write window. Should the swap invalidate metadata for both, or only the old index?",
      "Is it acceptable to block reads for up to 2 s while metadata refreshes, or must the refresh be lock-free?",
    ],
    standards_skills: [],
    notes: "Both answers change the design; stopping rather than guessing.",
  },
});

{
  const criteria = [
    "Editing tokenizer.toml takes effect for new batches within 5 s without a restart",
    "A malformed tokenizer.toml is rejected, logged, and the previous tokenizer stays active",
    "In-flight batches finish with the tokenizer they started with",
  ];
  RUNS.push({
    id: "20261125-130944",
    repo: "search-indexer",
    task: "Make the tokenizer config hot-reloadable",
    gate: IDX_GATE,
    tokens: 3118764,
    gateSecs: [140, 300],
    setup: {
      baseline_passed: true,
      baseline_failures: [],
      baseline_log: `${RUN_ROOT}/20261125-130944/gates/00-baseline.log`,
      size: "standard",
      size_reason: "File watcher plus a swap point in the pipeline.",
      repo_notes: "Tokenizer built once at startup in crates/indexer/src/main.rs.",
      compile_scope_command: "cargo check --workspace --all-targets",
    },
    locate: {
      symbols: { files: [{ path: "crates/indexer/src/tokenizer.rs", why: "Tokenizer::from_config" }], entrypoints: [], tests: [], gaps: [] },
      surface: { files: [{ path: "config/tokenizer.toml", why: "The file to watch" }], entrypoints: [], tests: [], gaps: [] },
      tests: { files: [{ path: "crates/indexer/tests/tokenizer.rs", why: "Golden-token tests" }], entrypoints: [], tests: ["crates/indexer/tests/tokenizer.rs"], gaps: [] },
    },
    plan: {
      summary: "Hold the tokenizer in an ArcSwap, watch the config file with a debounced watcher, validate before swapping.",
      pr_summary: "The tokenizer config now reloads on change without a restart. Bad configs are rejected and the running tokenizer stays in place.",
      commit_subject: "Hot-reload the tokenizer config",
      acceptance_criteria: criteria,
      must_not_change: ["Token output for the golden corpus"],
      tasks: [
        { id: "t1", title: "Hold the tokenizer behind ArcSwap", files: ["crates/indexer/src/tokenizer.rs", "crates/indexer/src/pipeline.rs"], steps: [], verification: "cargo test -p indexer", consumes: [], produces: ["SharedTokenizer"] },
        { id: "t2", title: "Watch and validate tokenizer.toml", files: ["crates/indexer/src/watcher.rs"], steps: [], verification: "cargo test -p indexer", consumes: ["SharedTokenizer"], produces: [] },
      ],
      seams: [],
      test_plan: ["Swap test with an in-flight batch", "Malformed-config test"],
      decisions: [{ decision: "arc-swap over RwLock", why: "Readers never block on reload" }],
      open_questions: [],
      standards_skills: [],
      notes: "",
    },
    implement: {
      t1: [ok(impl(["crates/indexer/src/tokenizer.rs", "crates/indexer/src/pipeline.rs", "Cargo.toml"], "Held the tokenizer in an ArcSwap; each batch loads it once at start."))],
      t2: [ok(impl(["crates/indexer/src/watcher.rs", "crates/indexer/src/main.rs", "crates/indexer/tests/tokenizer.rs"], "Added a debounced watcher that validates tokenizer.toml before swapping."))],
    },
    deslop: {
      removed: [{ file: "crates/indexer/src/watcher.rs", what: "Logging the same error twice", kind: "redundant" }],
      left_alone: [],
      net_lines_delta: -2,
      changed_files: ["crates/indexer/src/watcher.rs"],
      behavior_preserved: true,
    },
    testDeslop: {
      removed: [{ file: "crates/indexer/tests/tokenizer.rs", test: "watcher_constructs", why: "Constructing the watcher is exercised by every other test", level: "integration" }],
      kept: [{ file: "crates/indexer/tests/tokenizer.rs", why: "Golden-token test pins must-not-change" }],
      renamed: [],
      observations: [],
      tests_removed: 1,
      changed_files: ["crates/indexer/tests/tokenizer.rs"],
      gate_still_green: true,
    },
    cycles: [
      {
        lenses: {
          standards: [f("crates/indexer/src/watcher.rs", 22, "major", "for event in rx {", "Raw notify events trigger a reload per write; editors write several times per save", "Use notify-debouncer-full")],
          criteria: [],
          correctness: [
            f("crates/indexer/src/watcher.rs", 51, "major", "tokenizer.store(Arc::new(t))", "A failed parse after a successful one leaves no log line naming the rejected file", "Log the path and the parse error at warn"),
            f("crates/indexer/src/pipeline.rs", 88, "minor", "let tok = shared.load();", "load() per document rather than per batch in the retry path", "Load once per batch in retry_batch too"),
          ],
        },
        judge: {
          pass: false,
          scores: sc(0.84, 0.76, 0.85, 0.86, 0.8),
          must_fix: [
            { file: "crates/indexer/src/watcher.rs", change: "Debounce file events before reloading", why: "One save triggers several reloads and several warn logs", raised_by: ["standards"] },
            { file: "crates/indexer/src/watcher.rs", change: "Log the rejected path and parse error at warn", why: "Criterion 2 requires the rejection to be logged", raised_by: ["correctness"] },
          ],
          deferred: [{ what: "load() per document rather than per batch in the retry path", why: "Retry path only; the swap is still per batch for criterion 3" }],
          dropped: [],
          recheck_lenses: ["standards", "correctness"],
          rationale: "Criterion 2 is not met without the log line; the reload storm is a real operational problem.",
        },
        fix: [
          ok({
            resolutions: [
              { item: "Debounce file events before reloading", action: "rejected", detail: "Already debounced: watcher.rs:14 wraps the watcher in notify-debouncer-full with a 500 ms window; line 22 iterates the debounced channel.", evidence: "watcher.rs:14-22; test reload_once_per_save" },
              { item: "Log the rejected path and parse error at warn", action: "fixed", detail: "warn!(path = %p.display(), error = %e, \"rejected tokenizer config\")", evidence: "watcher.rs:49" },
            ],
            out_of_scope_observations: [],
            changed_files: ["crates/indexer/src/watcher.rs"],
          }),
        ],
      },
      {
        lenses: {
          standards: { findings: [], coverage_notes: "Confirmed the debouncer wraps the watcher at watcher.rs:14." },
          correctness: { findings: [], coverage_notes: "Rejection now logged with path and error." },
        },
        judge: {
          pass: true,
          scores: sc(0.95, 0.89, 0.9, 0.87, 0.84),
          must_fix: [],
          deferred: [{ what: "load() per document rather than per batch in the retry path", why: "Retry path only; the swap is still per batch for criterion 3" }],
          dropped: [],
          recheck_lenses: [],
          rationale: "The fixer's rejection is correct: the events are already debounced. The log fix landed. Pass.",
        },
      },
    ],
    verify: [
      {
        result: {
          passed: true,
          doctor_ok: true,
          verdicts: [
            proven(criteria[0], "Changed lowercase=false; new batches used it after 1.2 s", "verify/reload.txt"),
            proven(criteria[1], "Broken TOML logged 'rejected tokenizer config' and tokens stayed unchanged", "verify/malformed.txt"),
            proven(criteria[2], "Batch started before the swap produced old-tokenizer output", "verify/inflight.txt"),
          ],
          notes: "",
        },
      },
    ],
    pr: { number: 349, branch: "shipit/tokenizer-hot-reload" },
  });
}

RUNS.push({
  id: "20261128-154210",
  repo: "search-indexer",
  task: "Fix the typo in the --max-batch-size help text",
  gate: IDX_GATE,
  tokens: 612904,
  prFailed: true, // gh was not authenticated on the machine that ran it
  gateSecs: [140, 260],
  implSecs: [60, 140],
  setup: {
    baseline_passed: true,
    baseline_failures: [],
    baseline_log: `${RUN_ROOT}/20261128-154210/gates/00-baseline.log`,
    size: "trivial",
    size_reason: "One string in one file.",
    repo_notes: "",
    compile_scope_command: "cargo check --workspace --all-targets",
  },
  plan: {
    summary: "Fix 'maxium' in the clap help string.",
    pr_summary: "Fixes a typo in the --max-batch-size help text.",
    commit_subject: "Fix typo in --max-batch-size help",
    acceptance_criteria: ["indexer --help shows 'maximum number of vectors per batch'"],
    must_not_change: ["The flag name and default"],
    tasks: [{ id: "t1", title: "Fix the help string", files: ["crates/indexer/src/cli.rs"], steps: ["maxium -> maximum"], verification: "cargo run -p indexer -- --help", consumes: [], produces: [] }],
    seams: [],
    test_plan: [],
    decisions: [],
    open_questions: [],
    standards_skills: [],
    notes: "",
  },
  implement: {
    t1: [ok(impl(["crates/indexer/src/cli.rs"], "Fixed 'maxium' to 'maximum' in the --max-batch-size help text."))],
  },
  deslop: { removed: [], left_alone: [], net_lines_delta: 0, changed_files: [], behavior_preserved: true },
  testDeslop: { removed: [], kept: [], renamed: [], observations: [], tests_removed: 0, changed_files: [], gate_still_green: true },
  cycles: [
    {
      lenses: {
        criteria: { findings: [], coverage_notes: "cli.rs:41 now reads 'maximum number of vectors per batch'." },
        correctness: { findings: [], coverage_notes: "String-only change." },
      },
      judge: {
        pass: true,
        scores: sc(1, 1, 1, 1, 0.7),
        must_fix: [],
        deferred: [],
        dropped: [],
        recheck_lenses: [],
        rationale: "One-word fix, nothing to weigh.",
      },
    },
  ],
  verify: [
    {
      result: {
        passed: true,
        doctor_ok: true,
        verdicts: [proven("indexer --help shows 'maximum number of vectors per batch'", "--help output contains the corrected string", "verify/help.txt")],
        notes: "",
      },
    },
  ],
  pr: { number: 351, branch: "shipit/fix-batch-size-help-typo" },
});

/* ------------------------------------------------------------------ *
 * /shipit-followup runs: answering review comments on an open PR.
 * ------------------------------------------------------------------ */
const FOLLOWUPS = [];

FOLLOWUPS.push({
  id: "pr-93-20261129-101500",
  runId: "20261129-101500",
  startMs: Date.UTC(2026, 10, 29, 10, 15, 0),
  repo: "web-console",
  gate: WEB_GATE,
  pr: { number: 93, branch: "shipit/session-expiry-warning" },
  collect: {
    on_branch: "shipit/session-expiry-warning",
    head_sha: "94a0421e5c1d7b3a8f20c6d94b1e07a35f8c2d16",
    base_branch: "main",
    tree_clean: true,
    pr_state: "OPEN",
    comments: [
      { id: "c1", author: "reviewer-1", body: "Focus should return to the element that opened the dialog when it closes.", file: "src/features/session/SessionExpiryDialog.tsx", line: 58, thread: "t1", resolved: false, is_review_body: false },
      { id: "c2", author: "reviewer-1", body: "Please debounce the refresh call; two tabs can fire it at once.", file: "src/auth/AuthProvider.tsx", line: 112, thread: "t2", resolved: false, is_review_body: false },
      { id: "c3", author: "reviewer-2", body: "Why 60 seconds and not 120?", file: "src/features/session/SessionExpiryDialog.tsx", line: 14, thread: "t3", resolved: false, is_review_body: false },
      { id: "c4", author: "reviewer-2", body: "Nice use of the live region.", thread: "t4", resolved: false, is_review_body: true },
      { id: "c5", author: "reviewer-1", body: "Typo in the changelog entry.", file: "CHANGELOG.md", line: 4, thread: "t5", resolved: true, is_review_body: false },
    ],
  },
  triage: {
    items: [
      { id: "c1", kind: "code_change", ask: "Restore focus to the opener on close", file: "src/features/session/SessionExpiryDialog.tsx", line: 58, change: "Store document.activeElement on open and focus it in the close handler.", reply: "Good catch. Focus now returns to the opener.", evidence: "" },
      { id: "c2", kind: "code_change", ask: "Debounce the session refresh call", file: "src/auth/AuthProvider.tsx", line: 112, change: "Debounce refresh() by 500 ms.", reply: "Looked at this closely, see below.", evidence: "" },
      { id: "c3", kind: "question", ask: "Why a 60 second warning?", file: "src/features/session/SessionExpiryDialog.tsx", line: 14, change: "", reply: "WARN_BEFORE_MS is 120000 (two minutes), per the task. The 60 s you see is the countdown's initial tick, not the threshold.", evidence: "" },
      { id: "c4", kind: "acknowledge", ask: "Praise for the live region", change: "", reply: "Thanks.", evidence: "" },
    ],
    summary: "Two code changes, one question answered from the code, one acknowledgement.",
  },
  address: {
    resolutions: [
      { id: "c1", action: "fixed", detail: "SessionExpiryDialog stores the opener on open and focuses it on close.", evidence: "SessionExpiryDialog.tsx:44-61; new test 'returns focus to the opener'" },
      { id: "c2", action: "rejected", detail: "refresh() already coalesces concurrent calls through the shared in-flight promise, so a second tab cannot double-fire it.", evidence: "AuthProvider.tsx:96-110 (inFlightRefresh); session.test.ts 'coalesces concurrent refreshes'" },
    ],
    changed_files: ["src/features/session/SessionExpiryDialog.tsx", "src/features/session/SessionExpiryDialog.test.tsx"],
    out_of_scope_observations: [],
  },
  publish: { pushed: true, replies_posted: 4, failures: [] },
});

FOLLOWUPS.push({
  id: "pr-219-20261129-134000",
  runId: "20261129-134000",
  startMs: Date.UTC(2026, 10, 29, 13, 40, 0),
  repo: "payments-api",
  gate: PAY_GATE,
  pr: { number: 219, branch: "shipit/webhook-retry-backoff" },
  collect: {
    on_branch: "shipit/webhook-retry-backoff",
    head_sha: "5d2f7a90c3e148b6a7d05f19e2c84b3a6f01d9e7",
    base_branch: "main",
    tree_clean: true,
    pr_state: "OPEN",
    comments: [
      { id: "c1", author: "reviewer-1", body: "Cap the backoff at 5 minutes.", file: "internal/webhooks/retry.go", line: 31, thread: "t1", resolved: true, is_review_body: false },
      { id: "c2", author: "reviewer-2", body: "LGTM once CI is green.", thread: "t2", resolved: true, is_review_body: true },
    ],
  },
});

/* ------------------------------------------------------------------ */

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const results = [...RUNS.map(simulate), ...FOLLOWUPS.map(simulateFollowup)];
for (const r of results) {
  console.log(`${r.id}  ${r.status.padEnd(12)}  ${r.files} artifact files`);
}
console.log(`\n${results.length} runs written to ${path.relative(process.cwd(), OUT) || OUT}`);

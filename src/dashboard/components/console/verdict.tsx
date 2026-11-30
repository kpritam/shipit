import { durStr, fmtTokens } from "@/lib/derive";
import type { DerivedRun, Run } from "@/lib/derive";

const VERDICT_TEXT: Record<Run["status"], string> = {
  pr_opened: "pr opened",
  needs_review: "pr opened, needs review",
  stopped_early: "checkpoint",
  needs_input: "needs input",
  in_progress: "in progress",
  blocked: "held",
  pr_failed: "pr failed",
  budget_exhausted: "out of budget",
  crashed: "crashed",
  baseline_red: "held",
  addressed: "addressed",
  nothing_to_do: "nothing to do",
};

const VERDICT_CLS: Record<Run["status"], "ok" | "hold" | "hot" | undefined> = {
  pr_opened: "ok",
  needs_review: "hold",
  stopped_early: "hold",
  needs_input: "hold",
  in_progress: undefined,
  blocked: "hot",
  pr_failed: "hot",
  budget_exhausted: "hold",
  crashed: "hot",
  baseline_red: "hot",
  addressed: "ok",
  nothing_to_do: "ok",
};

/** Ported from the prototype's `renderVerdict()`/`vd()`. Real-data guards
 * beyond the prototype: `run.pr` and `run.prNumber` can be null (a
 * blocked/needs_input run never reached the PR stage), which the prototype's
 * fixture (all `pr_opened`) never had to handle. */

function Cell({
  label,
  value,
  cls,
}: {
  label: string;
  value: React.ReactNode;
  cls?: "ok" | "hot" | "hold" | "wide" | "flex";
}) {
  return (
    <div className={`vd${cls === "wide" ? " wide" : cls === "flex" ? " flex" : ""}`}>
      <span className="lbl">{label}</span>
      <v className={cls && cls !== "wide" && cls !== "flex" ? cls : undefined}>{value}</v>
    </div>
  );
}

function PrValue({ pr, prNumber }: { pr: Run["pr"]; prNumber: number | null }) {
  if (pr?.url) {
    return (
      <a href={pr.url} target="_blank" rel="noopener">
        #{prNumber ?? "?"} ↗
      </a>
    );
  }
  // A follow-up run records only the PR number (no URL) - the PR exists, it
  // just cannot be linked from here.
  if (prNumber != null) {
    return <span className="num">#{prNumber}</span>;
  }
  return <span className="dim">not opened</span>;
}

function StartedValue({
  startMs,
  startedAt,
}: {
  startMs: number | null;
  startedAt: string | null;
}) {
  if (!startMs) {
    return <span className="dim">not recorded</span>;
  }
  return (
    <>
      <span className="num">{new Date(startedAt!).toISOString().slice(11, 19)}Z</span>{" "}
      <span className="dim">{new Date(startedAt!).toISOString().slice(0, 10)}</span>
    </>
  );
}

function TimingCells({
  startMs,
  startedAt,
  dur,
}: {
  startMs: number | null;
  startedAt: string | null;
  dur: string | null;
}) {
  if (!startMs && !dur) {
    return <Cell label="start & wall clock" value={<span className="dim">not recorded</span>} />;
  }
  return (
    <>
      <Cell label="started" value={<StartedValue startMs={startMs} startedAt={startedAt} />} />
      <Cell
        label="wall clock"
        value={dur ? <span className="num">{dur}</span> : <span className="dim">not recorded</span>}
      />
    </>
  );
}

function BranchValue({ branch }: { branch: string | null | undefined }) {
  return <span className="dim">{branch ?? "—"}</span>;
}

function BaseCommitValue({
  baseSha,
  commitSha,
}: {
  baseSha: string | null;
  commitSha?: string | null;
}) {
  return (
    <span className="dim num">
      {baseSha || "?"} {commitSha ? `→ ${commitSha.slice(0, 7)}` : ""}
    </span>
  );
}

function TokensValue({ tok }: { tok: string | null }) {
  if (!tok) {
    return <span className="dim">not recorded</span>;
  }
  return <span className="num">{tok}</span>;
}

function MustFixCell({ mustFix }: { mustFix: number | null | undefined }) {
  const n = mustFix ?? 0;
  return (
    <Cell
      label="must-fix left"
      value={<span className="num">{n}</span>}
      cls={n === 0 ? "ok" : "hot"}
    />
  );
}

function CriteriaProvenCell({
  proven,
  total,
}: {
  proven: number | null | undefined;
  total: number | null | undefined;
}) {
  const p = proven ?? 0;
  const t = total ?? 0;
  return (
    <Cell
      label="criteria proven"
      value={
        <span className="num">
          {p} / {t}
        </span>
      }
      cls={p === t ? "ok" : "hot"}
    />
  );
}

function StageArtifactsCell({ stagesLen, gapLen }: { stagesLen: number; gapLen: number }) {
  return (
    <Cell
      label="stage artifacts"
      value={
        <span className="num">
          {stagesLen - gapLen} / {stagesLen}
        </span>
      }
      cls={gapLen ? "hold" : "ok"}
    />
  );
}

export function Verdict({ derived: d }: { derived: DerivedRun }) {
  const r = d.run;
  const c = r.counts;
  const dur = durStr(d.durationMs);
  const tok = fmtTokens(r.tokensTotal);
  const verdictText = VERDICT_TEXT[r.status];
  const verdictCls = VERDICT_CLS[r.status];

  return (
    <section className="pnl a-verdict">
      <div className="verdict">
        <Cell
          label="run"
          value={
            <span className="num" style={{ viewTransitionName: `run-id-${r.id}` }}>
              {r.id}
            </span>
          }
        />
        <Cell
          label="verdict"
          value={<span style={{ viewTransitionName: `run-verdict-${r.id}` }}>{verdictText}</span>}
          cls={verdictCls as "ok" | "hot" | "hold" | undefined}
        />
        <Cell
          label="pull request"
          value={
            <span style={{ viewTransitionName: `run-pr-${r.id}` }}>
              <PrValue pr={r.pr} prNumber={r.prNumber} />
            </span>
          }
        />
        <div className="vd flex" title={r.pr?.branch ?? ""}>
          <span className="lbl">branch</span>
          <BranchValue branch={r.pr?.branch} />
        </div>
        <Cell
          label="base → commit"
          value={<BaseCommitValue baseSha={r.baseSha} commitSha={r.pr?.commitSha} />}
        />
        <Cell label="gate" value={<span className="dim">{r.gateCommand || "—"}</span>} />
        <TimingCells startMs={d.startMs} startedAt={r.startedAt} dur={dur} />
        <Cell label="tokens spent" value={<TokensValue tok={tok} />} />
        <Cell label="judge cycles" value={<span className="num">{d.judges.length}</span>} />
        <MustFixCell mustFix={c.must_fix} />
        <Cell label="deferred" value={<span className="num">{c.deferred ?? 0}</span>} cls="hold" />
        <CriteriaProvenCell proven={c.criteria_proven} total={c.criteria_total} />
        <StageArtifactsCell stagesLen={d.stages.length} gapLen={d.gapStages.length} />
      </div>
      <div className="verdict-task" title={r.task}>
        <span className="lbl">task</span>
        <p>{r.task}</p>
      </div>
    </section>
  );
}

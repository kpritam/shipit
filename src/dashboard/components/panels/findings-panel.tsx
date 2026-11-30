import { runLabel, judgeVerdict } from "@/lib/derive";
import { Fragment } from "react";
import type { ReactNode } from "react";
import type { DerivedRun } from "@/lib/derive";
import { SEV_ORDER } from "@/lib/constants";
import { SevBadge } from "@/components/badges";
import { correlateFindings } from "@/lib/findings";

/** Direct port of the prototype's `renderFindings()`. */

function LensBars({ byLens }: { byLens: Record<string, number> }) {
  const mx = Math.max(...Object.values(byLens));
  return (
    <>
      <div className="lens-hd">
        <span className="lbl">by review lens</span>
      </div>
      {Object.keys(byLens).map((k) => {
        const val = byLens[k] ?? 0;
        return (
          <div className="lensbar" key={k}>
            <span className="lbl">{k}</span>
            <span className="bar">
              <span style={{ width: `${(val / mx) * 100}%` }} />
            </span>
            <span className="v num">{val}</span>
          </div>
        );
      })}
    </>
  );
}

function SeverityBreakdown({
  bySeverity,
  byLens,
}: {
  bySeverity: Record<string, number>;
  byLens: Record<string, number> | undefined;
}) {
  const tot = SEV_ORDER.reduce((a, k) => a + (bySeverity[k] ?? 0), 0);
  return (
    <>
      <div className="stackbar" role="img" aria-label="findings by severity">
        {SEV_ORDER.map((k) => {
          const n = bySeverity[k] ?? 0;
          if (!n) {
            return null;
          }
          return (
            <span key={k} style={{ width: `${(n / tot) * 100}%`, background: `var(--${k})` }}>
              {n}
            </span>
          );
        })}
      </div>
      <div className="stackkey">
        {SEV_ORDER.map((k) => (
          <SevBadge key={k} sev={k} n={bySeverity[k] ?? 0} />
        ))}
      </div>
      {byLens && <LensBars byLens={byLens} />}
    </>
  );
}

function NoBreakdownNote({ findingsTotal }: { findingsTotal: number }) {
  return (
    <p className="pnl-note">
      {`${findingsTotal} findings recorded in total, but this run's artifacts carry no severity or lens breakdown at the run level. The per-lens detail it does keep lives inside judge cycle 0 (security, standards, correctness), reachable from the pipeline view.`}
    </p>
  );
}

function NoCountsNote({ run }: { run: DerivedRun["run"] }) {
  const correlated = correlateFindings(run).length;
  return (
    <p className="pnl-note">
      {`manifest.counts was never recorded for this run - there is no run-level severity or lens breakdown to show. `}
      {correlated > 0
        ? `Its per-lens review artifacts do carry ${correlated} real finding${correlated === 1 ? "" : "s"}, viewable on the findings page, just not summarized here.`
        : `Its per-lens review artifacts carry none either, from what this app could read.`}
    </p>
  );
}

function JudgeTrail({ judges }: { judges: DerivedRun["judges"] }) {
  return (
    <>
      {judges.map((j, i) => {
        const verdict = judgeVerdict(j);
        const n = verdict ? (j.detail.must_fix || []).length : "…";
        return (
          <Fragment key={j.id}>
            {i > 0 && (
              <span className="trail-arw" aria-hidden="true">
                →
              </span>
            )}
            <span className="trail-chip" data-v={verdict ?? "pending"}>
              <b>c{j.cycle}</b>
              <v>{n}</v>
            </span>
          </Fragment>
        );
      })}
    </>
  );
}

function FindingsBlock({ d }: { d: DerivedRun }) {
  const r = d.run;
  const c = r.counts;
  const bySeverity = c.findings_by_severity;
  const byLens = c.findings_by_lens;

  let body: ReactNode;
  if (bySeverity && r.hasCounts) {
    body = <SeverityBreakdown bySeverity={bySeverity} byLens={byLens} />;
  } else if (r.hasCounts) {
    body = <NoBreakdownNote findingsTotal={c.findings_total ?? 0} />;
  } else {
    body = <NoCountsNote run={r} />;
  }

  return (
    <div className="fnd-run">
      <div className="fnd-hd">
        <b>{runLabel(r)}</b>
        <span className="num" style={{ color: r.hasCounts ? "var(--ink-3)" : "var(--gap)" }}>
          {r.hasCounts ? `${c.findings_total ?? 0} findings` : "count not recorded"}
        </span>
        {r.hasCounts && (
          <span className="lbl">{`${c.must_fix ?? 0} unresolved · ${c.deferred ?? 0} deferred`}</span>
        )}
      </div>
      {body}
      <div className="trail">
        <span className="lbl">must-fix per judge cycle</span>
        <div className="trail-row">
          <JudgeTrail judges={d.judges} />
        </div>
      </div>
    </div>
  );
}

export function FindingsPanel({ runs }: { runs: DerivedRun[] }) {
  const total = runs.reduce((a, d) => a + (d.run.counts.findings_total ?? 0), 0);
  return (
    <section className="pnl a-findings">
      <div className="pnl-hd">
        <h2>Findings by severity</h2>
        <div className="rd">
          <span className="lbl">total</span>
          <b className="num">{total}</b>
        </div>
      </div>
      <div className="pnl-bd">
        {runs.map((d) => (
          <FindingsBlock key={d.run.id} d={d} />
        ))}
      </div>
    </section>
  );
}

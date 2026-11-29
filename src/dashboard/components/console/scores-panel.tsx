import { SCORE_KEYS, SEV_ORDER } from "@/lib/constants";
import type { DerivedRun } from "@/lib/derive";
import { SevBadge, GapBadge } from "@/components/badges";
import { TrajectoryChart } from "@/components/canvas/trajectory-chart";

/** Ported from `renderScores()` + `renderFindingsMix()`. */

function scoreOf(stage: DerivedRun["judges"][number], key: string): number | undefined {
  return stage.detail?.scores?.[key];
}

function deltaDir(v: number, prev: number | null | undefined): "up" | "dn" | "eq" | undefined {
  if (prev == null) {
    return undefined;
  }
  if (v > prev) {
    return "up";
  }
  if (v < prev) {
    return "dn";
  }
  return "eq";
}

function FindingsMix({ derived: d }: { derived: DerivedRun }) {
  const c = d.run.counts;
  if (!c.findings_by_severity) {
    return (
      <div className="fmix">
        <div className="fmix-hd">
          <h3>Findings behind those scores</h3>
          <span className="num">{c.findings_total ?? 0}</span>
        </div>
        <div className="fmix-gap">
          <GapBadge text="no run-level breakdown" />
          <p>
            This run kept {c.findings_total ?? 0} findings but no severity or lens split at the run
            level. The per-lens detail it did keep sits inside judge cycle 0, one click away in the
            graph.
          </p>
        </div>
      </div>
    );
  }
  const sev = c.findings_by_severity;
  const total = SEV_ORDER.reduce((a, k) => a + (sev[k as keyof typeof sev] ?? 0), 0) || 1;
  const byLens = c.findings_by_lens ?? {};
  const maxLens = Math.max(1, ...Object.values(byLens));
  return (
    <div className="fmix">
      <div className="fmix-hd">
        <h3>Findings behind those scores</h3>
        <span className="num">{c.findings_total ?? 0}</span>
      </div>
      <div className="stackbar" role="img" aria-label="findings by severity">
        {SEV_ORDER.map((k) => {
          const n = sev[k as keyof typeof sev] ?? 0;
          if (!n) {
            return null;
          }
          return (
            <span key={k} style={{ width: `${(n / total) * 100}%`, background: `var(--${k})` }}>
              {n}
            </span>
          );
        })}
      </div>
      <div className="stackkey">
        {SEV_ORDER.map((k) => (
          <SevBadge key={k} sev={k} n={sev[k as keyof typeof sev] ?? 0} />
        ))}
      </div>
      {Object.keys(byLens).map((k) => (
        <div className="lensbar" key={k}>
          <span className="lbl">{k}</span>
          <span className="bar">
            <span style={{ width: `${(byLens[k]! / maxLens) * 100}%` }} />
          </span>
          <span className="v num">{byLens[k]}</span>
        </div>
      ))}
    </div>
  );
}

export function ScoresPanel({ derived: d }: { derived: DerivedRun }) {
  const judges = d.judges;
  return (
    <section className="pnl a-scores">
      <div className="pnl-hd">
        <h2>Scores per judge cycle</h2>
        <div className="rd">
          <span className="lbl">final</span>
          <b className="num">{(d.run.scores?.criteria_met ?? 0).toFixed(2)}</b>
        </div>
      </div>
      <div className="pnl-bd">
        <div className="traj">
          <TrajectoryChart judges={judges} />
        </div>
        <table className="matrix">
          <thead className="final">
            <tr>
              <th>criterion</th>
              {judges.map((j) => (
                <th key={j.id}>c{j.cycle}</th>
              ))}
              <th title="the last judge cycle's score, the one the run shipped on">final</th>
            </tr>
          </thead>
          <tbody>
            {SCORE_KEYS.map((sk, si) => (
              <tr key={sk.k}>
                <td className="k">
                  <i style={{ background: `var(--s${si + 1})` }} />
                  {sk.short}
                </td>
                {judges.map((j, i) => {
                  const v = scoreOf(j, sk.k) ?? 0;
                  const prev = i > 0 ? scoreOf(judges[i - 1]!, sk.k) : null;
                  const dd = deltaDir(v, prev);
                  return (
                    <td className="c" data-d={dd} key={j.id}>
                      {v.toFixed(2)}
                      <u
                        style={{
                          width: `${(v * 100).toFixed(0)}%`,
                          background: `var(--s${si + 1})`,
                        }}
                      />
                    </td>
                  );
                })}
                <td className="c fin">{(d.run.scores?.[sk.k] ?? 0).toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="matrix-note">
          Swatches key the chart above. <b>Final</b> is the last cycle, the score it shipped on.
        </p>
      </div>
      <FindingsMix derived={d} />
    </section>
  );
}

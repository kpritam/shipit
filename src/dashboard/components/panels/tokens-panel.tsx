import type { DerivedRun } from "@/lib/derive";
import { fmtTokens } from "@/lib/derive";

/** New panel, no prototype analog (`tokens_total` postdates it) - built from
 * the same CSS-bar vocabulary as PhasesPanel/FindingsPanel rather than
 * recharts, per the design doc's "tables/bars by default" rule: this is one
 * scalar per run, not a genuine time series or distribution. Sorted oldest
 * to newest, same convention as Delta's comparison. Every run that predates
 * the harness's `budget.spent()` counter - which is every run on disk before
 * it existed - renders as a hatched "not recorded" row, never a silent
 * zero-width bar indistinguishable from a genuine zero spend. */

function median(values: number[]): number | null {
  if (!values.length) {
    return null;
  }
  const sorted = [...values].toSorted((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export function TokensPanel({ runs }: { runs: DerivedRun[] }) {
  const sorted = [...runs].toSorted((x, y) => (x.t1 ?? x.t0 ?? 0) - (y.t1 ?? y.t0 ?? 0));
  const recorded = sorted.map((d) => d.run.tokensTotal).filter((n): n is number => n != null);
  const max = recorded.length ? Math.max(...recorded) : 0;
  const med = median(recorded);

  return (
    <section className="pnl a-tokens">
      <div className="pnl-hd">
        <h2>Token spend per run</h2>
        <div className="rd">
          <span className="lbl">median</span>
          <b className="num">{med == null ? "not recorded" : fmtTokens(med)}</b>
        </div>
      </div>
      <div className="pnl-bd">
        {sorted.length === 0 ? (
          <p className="pnl-note">No runs in this scope yet.</p>
        ) : (
          <>
            {sorted.map((d) => {
              const n = d.run.tokensTotal;
              const pct = n != null && max > 0 ? (n / max) * 100 : 0;
              return (
                <div className="tok-row" key={d.run.id} data-gap={n == null ? "1" : "0"}>
                  <span className="lbl">PR #{d.run.prNumber ?? "—"}</span>
                  <span className="bar">
                    <span style={{ width: `${pct}%` }} />
                  </span>
                  <span className={`v num${n == null ? " dim" : ""}`}>
                    {n == null ? "not recorded" : fmtTokens(n)}
                  </span>
                </div>
              );
            })}
            <p className="pnl-note">
              {recorded.length === 0
                ? "Every run in this scope predates the harness's per-run token counter (tokens_total in manifest.json) - these rows are not estimated, they are simply not recorded."
                : recorded.length < sorted.length
                  ? `${recorded.length} of ${sorted.length} run${sorted.length === 1 ? "" : "s"} in this scope recorded tokens_total; the rest predate that field.`
                  : "Every run in this scope recorded its own whole-run token spend."}
            </p>
          </>
        )}
      </div>
    </section>
  );
}

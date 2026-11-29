import type { ReactNode } from "react";
import type { DerivedRun } from "@/lib/derive";

/** Direct port of the prototype's `tk()`/`renderTicker()`. One deliberate fix
 * vs. the literal prototype: "prs opened" hardcoded `RUNS.length` for the
 * value cell, which only happened to be correct because the prototype's
 * fixture data was 100% `pr_opened` runs. Real data includes
 * blocked/needs_input/baseline_red runs, so the value is computed for real
 * here; every other cell's arithmetic is left exactly as the prototype had
 * it. */

function Tk({
  label,
  value,
  sub,
  kind,
}: {
  label: string;
  value: ReactNode;
  sub?: string;
  kind?: "ok" | "hot" | "hold";
}) {
  return (
    <div className="tk" data-k={kind}>
      <span className="lbl">{label}</span>
      <v>
        {value}
        {sub ? <s>{sub}</s> : null}
      </v>
    </div>
  );
}

export function Ticker({ runs }: { runs: DerivedRun[] }) {
  const j = runs.reduce((a, d) => a + d.judges.length, 0);
  const fx = runs.reduce((a, d) => a + (d.run.counts.fix_cycles || 0), 0);
  const f = runs.reduce((a, d) => a + (d.run.counts.findings_total || 0), 0);
  const mf = runs.reduce((a, d) => a + (d.run.counts.must_fix || 0), 0);
  const df = runs.reduce((a, d) => a + (d.run.counts.deferred || 0), 0);
  const cp = runs.reduce((a, d) => a + (d.run.counts.criteria_proven || 0), 0);
  const ct = runs.reduce((a, d) => a + (d.run.counts.criteria_total || 0), 0);
  const gp = runs.reduce((a, d) => a + d.gapStages.length, 0);
  const st = runs.reduce((a, d) => a + d.stages.length, 0);
  const vc = runs.reduce((a, d) => a + (d.verifyFail ? 1 : 0), 0);
  const prsOpened = runs.filter((d) => d.run.status === "pr_opened").length;
  const gateCmds = [...new Set(runs.map((d) => d.run.gateCommand))];

  return (
    <section className="pnl a-ticker">
      <div className="ticker">
        <Tk label="runs archived" value={runs.length} />
        <Tk label="prs opened" value={prsOpened} sub={`/ ${runs.length} runs`} kind="ok" />
        <Tk label="criteria proven" value={cp} sub={`/ ${ct}`} kind="ok" />
        <Tk label="must-fix outstanding" value={mf} kind="ok" />
        <Tk label="judge cycles run" value={j} sub={`/ ${fx} fix cycles`} />
        <Tk label="findings surfaced" value={f} />
        <Tk label="deferred for a human" value={df} kind="hold" />
        <Tk label="verify catches" value={vc} sub="after judge pass" kind={vc ? "hot" : "ok"} />
        <Tk label="stage artifacts missing" value={gp} sub={`/ ${st}`} kind="hold" />
        <div className="tk tk-title">
          {`fleet readout  //  ${gateCmds.join(" / ")} as the gate`}
        </div>
      </div>
    </section>
  );
}

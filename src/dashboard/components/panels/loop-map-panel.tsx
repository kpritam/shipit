import { runLabel, judgeVerdict } from "@/lib/derive";
import type { ReactNode } from "react";
import type { DerivedRun } from "@/lib/derive";

/** Direct port of the prototype's `renderLoopMap()`. The `catchNote` "verify
 * clean" branch is written defensively vs. the literal prototype (which
 * assumed a verify stage always exists) since a real blocked/needs_input run
 * may have no verify stage at all. */

function LoopMapBlock({ d }: { d: DerivedRun }) {
  const r = d.run;
  const parts: ReactNode[] = [];
  d.judges.forEach((j) => {
    const fix = r.stages.find(
      (s) => s.type === "fix" && s.phase === "review-loop" && s.cycle === j.cycle,
    );
    const v = judgeVerdict(j) ?? "pending";
    parts.push(
      <span className="lmap-node" data-v={v} key={`judge-${j.id}`}>
        <b>
          {{ pass: "✓", fail: "✕", pending: "…" }[v]} judge c{j.cycle}
        </b>
        <s>{v === "pending" ? "no verdict" : `${(j.detail.must_fix ?? []).length} must-fix`}</s>
      </span>,
    );
    if (fix) {
      parts.push(
        <span className="lmap-arw" data-hot="1" aria-hidden="true" key={`arw1-${fix.id}`}>
          →
        </span>,
      );
      parts.push(
        <span className="lmap-node" data-v="fix" key={`fix-${fix.id}`}>
          <b>✚ fix c{j.cycle}</b>
          <s>{fix.detail.resolutions.length} resolved</s>
        </span>,
      );
      parts.push(
        <span className="lmap-arw" aria-hidden="true" key={`arw2-${fix.id}`}>
          ↷
        </span>,
      );
    }
  });

  let catchNote: ReactNode = null;
  if (d.verifyFail) {
    catchNote = (
      <div className="lmap-catch">
        <b>out-of-band catch after judge pass</b>
        {d.verifyFail.summary}
      </div>
    );
  } else {
    const vpass = r.stages.find((s) => s.type === "verify");
    catchNote = vpass ? (
      <div
        className="lmap-catch"
        style={{
          borderColor: "oklch(0.800 0.150 158 / .45)",
          background: "oklch(0.800 0.150 158 / .06)",
        }}
      >
        <b style={{ color: "var(--pass)" }}>verify clean on first attempt</b>
        {vpass.summary}
      </div>
    ) : null;
  }

  return (
    <div className="lmap-run">
      <div className="fnd-hd">
        <b>{runLabel(r)}</b>
        <span className="lbl">{`${d.judges.length} judge cycle${d.judges.length === 1 ? "" : "s"} · ${r.counts.fix_cycles ?? 0} fix cycles`}</span>
      </div>
      <div className="lmap-chain">{parts}</div>
      {catchNote}
    </div>
  );
}

export function LoopMapPanel({ runs }: { runs: DerivedRun[] }) {
  return (
    <section className="pnl a-loopmap">
      <div className="pnl-hd">
        <h2>Review loop, end to end</h2>
        <div className="rd">
          <span className="lbl">fail → fix → re-review</span>
        </div>
      </div>
      <div className="pnl-bd">
        {runs.map((d) => (
          <LoopMapBlock key={d.run.id} d={d} />
        ))}
      </div>
    </section>
  );
}

import { runLabel } from "@/lib/derive";
import type { DerivedRun } from "@/lib/derive";
import { GapBadge, StatusBadge } from "@/components/badges";

/** Direct port of the prototype's `renderIntegrity()`. */

function IntegrityBlock({ d }: { d: DerivedRun }) {
  const r = d.run;
  return (
    <div className="intg-run">
      <div className="fnd-hd">
        <b>{runLabel(r)}</b>
        {d.gapStages.length ? (
          <GapBadge text={`${d.gapStages.length} of ${d.stages.length} stages`} />
        ) : (
          <StatusBadge status="pass" text="full trail" />
        )}
      </div>
      <div
        className="intg-cells"
        role="img"
        aria-label={`${d.gapStages.length} of ${d.stages.length} stages have a missing artifact`}
      >
        {d.stages.map((s) => (
          <i key={s.id} data-g={s.detail && s.detail.evidenceGap ? 1 : 0} title={s.label} />
        ))}
      </div>
      <p className="intg-txt">{r.archiveNote}</p>
    </div>
  );
}

export function IntegrityPanel({ runs }: { runs: DerivedRun[] }) {
  return (
    <section className="pnl a-integrity">
      <div className="pnl-hd">
        <h2>Evidence integrity</h2>
        <div className="rd">
          <span className="lbl">one cell per stage</span>
        </div>
      </div>
      <div className="pnl-bd">
        {runs.map((d) => (
          <IntegrityBlock key={d.run.id} d={d} />
        ))}
        <p className="pnl-note">
          A hatched cell means the pipeline itself recorded that the stage artifact was not
          retained. Those stages are still shown, labelled, and traced to whatever did survive,
          rather than quietly dropped.
        </p>
      </div>
    </section>
  );
}

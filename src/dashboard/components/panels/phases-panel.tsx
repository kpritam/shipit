import type { DerivedRun } from "@/lib/derive";
import { durStr, shortDur } from "@/lib/derive";
import { PHASES, PHASE_RGB } from "@/lib/constants";
import type { Stage } from "@/lib/schema";
import { GapBadge, StatusBadge } from "@/components/badges";

/** Direct port of the prototype's `renderPhases()`/`slowestGaps()`/
 * `timingNote()`. `PHASES`/`PHASE_RGB` are parallel arrays in `lib/constants`
 * (no `.rgb` property on `PHASES` itself, unlike the prototype's canvas-facing
 * `PHASES` fixture) - zipped once here into a single `{id,label,rgb}[]`. */

const PH = PHASES.map((p, i) => ({ ...p, rgb: PHASE_RGB[i]! }));

function timingNote(runs: DerivedRun[]): string {
  const timed = runs.filter((d) => d.proportional);
  const untimed = runs.filter((d) => !d.proportional);
  if (!untimed.length) {
    return "Every run here stamped enough stages to show real elapsed time. Nothing is interpolated.";
  }
  if (!timed.length) {
    return "No run here recorded enough timestamps for real elapsed time, so these bars are sized by stage count instead.";
  }
  return (
    runs
      .map(
        (d) =>
          `PR #${d.run.prNumber ?? "—"}` +
          (d.proportional
            ? " stamped every stage, so its bar is real elapsed time"
            : " stamped only its final stage, so its bar is sized by stage count and marked as such"),
      )
      .join("; ") + ". Nothing here is interpolated."
  );
}

interface Gap {
  ms: number;
  into: Stage;
}

function SlowestGaps({ runs }: { runs: DerivedRun[] }) {
  const d = runs.find((r) => r.stages.filter((s) => s.at).length >= 3);
  if (!d) {
    return null;
  }
  const st = d.stages.filter((s) => s.at);
  const gaps: Gap[] = [];
  for (let i = 1; i < st.length; i++) {
    const into = st[i]!;
    const from = st[i - 1]!;
    gaps.push({ ms: Date.parse(into.at!) - Date.parse(from.at!), into });
  }
  const top = [...gaps].toSorted((a, b) => b.ms - a.ms).slice(0, 3);
  const mx = top[0] ? top[0].ms : 1;
  return (
    <div className="slow">
      <span className="lbl">{`longest waits between consecutive stamps · PR #${d.run.prNumber ?? "—"} only`}</span>
      {top.map((g) => {
        const ph = PH.find((p) => p.id === g.into.phase) ?? PH[0]!;
        return (
          <div className="slow-row" key={g.into.id}>
            <v className="num">{(shortDur(g.ms) || "").replace("+", "")}</v>
            <span className="bar">
              <span style={{ width: `${((g.ms / mx) * 100).toFixed(1)}%`, background: ph.rgb }} />
            </span>
            <b>{`into ${g.into.label}`}</b>
          </div>
        );
      })}
    </div>
  );
}

interface PhaseSeg {
  ph: (typeof PH)[number];
  n: number;
  ms: number | null;
}

function PhaseRun({ d }: { d: DerivedRun }) {
  const stamped = d.stages.filter((s) => s.at);
  const timed = stamped.length >= 3;

  const per = PH.reduce<PhaseSeg[]>((acc, ph, pi) => {
    const inPh = d.stages.filter((s) => s.phase === ph.id);
    if (!inPh.length) {
      return acc;
    }
    let ms: number | null = null;
    if (timed) {
      const first = inPh.find((s) => s.at);
      const nextPh = PH.slice(pi + 1)
        .map((p) => d.stages.find((s) => s.phase === p.id && s.at))
        .find(Boolean);
      const end = nextPh
        ? Date.parse(nextPh.at!)
        : d.run.finishedAt
          ? Date.parse(d.run.finishedAt)
          : null;
      if (first && end != null) {
        ms = Math.max(0, end - Date.parse(first.at!));
      }
    }
    acc.push({ ph, n: inPh.length, ms });
    return acc;
  }, []);

  const totalMs = per.reduce((a, p) => a + (p.ms ?? 0), 0);
  const totalN = per.reduce((a, p) => a + p.n, 0);

  const segs = per.map((p) => {
    const w = timed && totalMs ? ((p.ms ?? 0) / totalMs) * 100 : (p.n / totalN) * 100;
    const title = `${p.ph.label}: ${p.n} stages${p.ms == null ? "" : `, ${durStr(p.ms) || ""}`}`;
    return (
      <span
        key={p.ph.id}
        className="phb-seg"
        style={{ width: `${w.toFixed(2)}%`, background: p.ph.rgb }}
        title={title}
      />
    );
  });

  const legs = per.map((p) => (
    <span className="phb-leg" key={p.ph.id}>
      <i style={{ background: p.ph.rgb }} />
      <b>{p.ph.label.toLowerCase()}</b>
      <v className="num">{p.ms == null ? `${p.n}st` : (shortDur(p.ms) || "0s").replace("+", "")}</v>
    </span>
  ));

  return (
    <div className="phb-run">
      <div className="phb-hd">
        <b>PR #{d.run.prNumber ?? "—"}</b>
        {timed ? (
          <StatusBadge status="pass" text="real elapsed" />
        ) : (
          <GapBadge text="widths are stage counts" />
        )}
        <span className="lbl">{timed ? `${durStr(d.durationMs)} total` : `${totalN} stages`}</span>
      </div>
      <div
        className={`phb-bar${timed ? "" : " est"}`}
        role="img"
        aria-label={`phase profile for PR ${d.run.prNumber ?? "—"}`}
      >
        {segs}
      </div>
      <div className="phb-legs">{legs}</div>
    </div>
  );
}

export function PhasesPanel({ runs }: { runs: DerivedRun[] }) {
  return (
    <section className="pnl a-phases">
      <div className="pnl-hd">
        <h2>Where the run spent itself</h2>
        <div className="rd">
          <span className="lbl">phase by phase</span>
        </div>
      </div>
      <div className="pnl-bd">
        {runs.map((d) => (
          <PhaseRun key={d.run.id} d={d} />
        ))}
        <SlowestGaps runs={runs} />
        <p className="pnl-note">
          {runs.length === 0 ? "No runs in this scope yet." : timingNote(runs)}
        </p>
      </div>
    </section>
  );
}

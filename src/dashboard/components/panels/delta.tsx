import type { ReactNode } from "react";
import { pickScoredPair } from "@/lib/derive";
import type { DerivedRun } from "@/lib/derive";
import { SCORE_KEYS } from "@/lib/constants";

/** Direct port of the prototype's `renderDelta()`/`cmpRows()`/`recoveryNote()`.
 * Compares the oldest vs. newest run in the array passed in - already
 * pre-scoped by the caller (a single repo, or the whole fleet). */

const TICK_VALUES = [0.5, 0.6, 0.7, 0.8, 0.9, 1];

function px(v: number): number {
  return ((v - 0.5) / 0.5) * 100;
}

function recoveryNote(d: DerivedRun): string {
  const js = d.judges;
  const lbl = `PR #${d.run.prNumber ?? "—"}`;
  if (js.length < 2) {
    return "";
  }
  const vals = js.map((j) => (j.detail.scores?.criteria_met as number | undefined) ?? 0);
  const first = vals[0]!;
  const final = vals.at(-1)!;
  const mid = vals.slice(1, -1);
  const dip = mid.length ? Math.min(...mid) : null;
  if (dip != null && dip < first && final > dip) {
    return `${lbl} paid its points back over ${js.length} cycles: its criteria_met opened at ${first.toFixed(2)}, dipped to ${dip.toFixed(2)}, and closed at ${final.toFixed(2)}.`;
  }
  if (d.run.counts.fix_cycles) {
    return `${lbl} needed ${d.run.counts.fix_cycles} fix cycle${
      d.run.counts.fix_cycles === 1 ? "" : "s"
    } before its criteria score closed at ${final.toFixed(2)}.`;
  }
  return "";
}

function CmpRows({ a, b }: { a: DerivedRun; b: DerivedRun }) {
  const ca = a.run.counts;
  const cb = b.run.counts;
  const aLbl = `#${a.run.prNumber ?? "—"}`;
  const bLbl = `#${b.run.prNumber ?? "—"}`;
  // A manifest with no `counts` object is "not recorded", not a run with zero findings.
  const count = (d: DerivedRun, v: number | undefined): ReactNode =>
    d.run.hasCounts ? (v ?? 0) : "not recorded";
  const proven = (d: DerivedRun): ReactNode =>
    d.run.hasCounts
      ? `${d.run.counts.criteria_proven ?? 0}/${d.run.counts.criteria_total ?? 0}`
      : "not recorded";
  const rows: [string, ReactNode, ReactNode][] = [
    ["stages run", a.stages.length, b.stages.length],
    ["judge cycles", a.judges.length, b.judges.length],
    ["findings", count(a, ca.findings_total), count(b, cb.findings_total)],
    ["deferred for a human", count(a, ca.deferred), count(b, cb.deferred)],
    ["criteria proven", proven(a), proven(b)],
    ["stage artifacts missing", a.gapStages.length, b.gapStages.length],
  ];
  return (
    <div className="cmp">
      <div className="cmp-row hd">
        <span className="lbl">in counts</span>
        <span className="num a">{aLbl}</span>
        <span className="num b">{bLbl}</span>
      </div>
      {rows.map(([k, va, vb]) => (
        <div className="cmp-row" key={k}>
          <span className="lbl">{k}</span>
          <span className="num a">{va}</span>
          <span className="num b">{vb}</span>
        </div>
      ))}
    </div>
  );
}

export function Delta({ runs }: { runs: DerivedRun[] }) {
  if (runs.length === 0) {
    return null;
  }

  const pair = pickScoredPair(runs);

  if (!pair) {
    const scoredCount = runs.filter((d) => d.run.scores != null).length;
    return (
      <section className="pnl a-delta">
        <div className="pnl-hd">
          <h2>Final scores, run against run</h2>
          <div className="rd">
            <span className="lbl">axis starts at 0.50</span>
          </div>
        </div>
        <div className="pnl-bd">
          <p className="pnl-note">
            {`Not enough scored runs in this scope yet to compare final scores: ${scoredCount} of ${runs.length} run${
              runs.length === 1 ? "" : "s"
            } recorded scores, and a comparison needs two.`}
          </p>
        </div>
      </section>
    );
  }

  const { a, b } = pair;
  const aScores = a.run.scores!;
  const bScores = b.run.scores!;
  const aLbl = `PR #${a.run.prNumber ?? "—"}`;
  const bLbl = `PR #${b.run.prNumber ?? "—"}`;

  const winsB = SCORE_KEYS.filter((sk) => (bScores[sk.k] ?? 0) > (aScores[sk.k] ?? 0)).length;
  const winsA = SCORE_KEYS.filter((sk) => (aScores[sk.k] ?? 0) > (bScores[sk.k] ?? 0)).length;
  let note: string;
  if (winsB === SCORE_KEYS.length) {
    note = `${bLbl} scores higher than ${aLbl} on every axis.`;
  } else if (winsA === SCORE_KEYS.length) {
    note = `${aLbl} scores higher than ${bLbl} on every axis.`;
  } else if (!winsA && !winsB) {
    note = `${aLbl} and ${bLbl} land on identical scores across the board.`;
  } else {
    note = `${bLbl} leads on ${winsB} of ${SCORE_KEYS.length} axes; ${aLbl} leads on ${winsA} of ${SCORE_KEYS.length}.`;
  }

  const extra = [recoveryNote(b), recoveryNote(a)].filter(Boolean);
  if (extra.length) {
    note += " " + extra.join(" ");
  }

  return (
    <section className="pnl a-delta">
      <div className="pnl-hd">
        <h2>Final scores, run against run</h2>
        <div className="rd">
          <span className="lbl">axis starts at 0.50</span>
        </div>
      </div>
      <div className="pnl-bd">
        <div className="dumb">
          <div className="dumb-row hd">
            <span />
            <span className="dumb-axis">
              {TICK_VALUES.map((v) => (
                <span key={v} style={{ left: `${px(v)}%` }}>
                  {v.toFixed(2)}
                </span>
              ))}
            </span>
            <span className="dumb-num k">
              <i>{aLbl}</i>
              <b>{bLbl}</b>
            </span>
          </div>
          {SCORE_KEYS.map((sk) => {
            const va = aScores[sk.k] ?? 0;
            const vb = bScores[sk.k] ?? 0;
            const lo = Math.min(px(va), px(vb));
            const hi = Math.max(px(va), px(vb));
            const dd = vb > va ? "up" : vb < va ? "dn" : "eq";
            return (
              <div className="dumb-row" key={sk.k}>
                <span className="lbl">{sk.short}</span>
                <span className="dumb-track">
                  <span className="dumb-link" style={{ left: `${lo}%`, width: `${hi - lo}%` }} />
                  <span className="dumb-dot" data-r="a" style={{ left: `${px(va)}%` }} />
                  <span className="dumb-dot" data-r="b" style={{ left: `${px(vb)}%` }} />
                </span>
                <span className="dumb-num">
                  <i>{va.toFixed(2)}</i>
                  <b>{vb.toFixed(2)}</b>
                  <u data-d={dd}>{dd === "up" ? "▲" : dd === "dn" ? "▼" : "="}</u>
                </span>
              </div>
            );
          })}
        </div>
        <div className="dumb-lgd">
          <span>
            <i style={{ background: "var(--ph-implement)" }} />
            {`${aLbl} · ${a.judges.length} judge cycle${a.judges.length === 1 ? "" : "s"}${
              a.verifyFail ? " + verify catch" : ""
            }`}
          </span>
          <span>
            <i style={{ background: "var(--ph-review)" }} />
            {`${bLbl} · ${b.judges.length} judge cycle${b.judges.length === 1 ? "" : "s"}${
              b.verifyFail ? " + verify catch" : ""
            }`}
          </span>
        </div>
        <p className="pnl-note" style={{ marginTop: 10 }}>
          {note}
        </p>
        <CmpRows a={a} b={b} />
      </div>
    </section>
  );
}

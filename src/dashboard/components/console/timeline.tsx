import Link from "next/link";
import { fmtClock, shortDur } from "@/lib/derive";
import type { DerivedRun } from "@/lib/derive";
import type { Stage } from "@/lib/schema";
import { GapBadge, StatusBadge } from "@/components/badges";

/** Ported from `renderTimeline()`. `focusId` (the `?stage=` param, read by the
 * caller) drives `data-sel` on the matching event exactly like the
 * prototype's `applyFocus()`; the event buttons are real links to that query
 * param instead of a `go(2, ...)` call. */

interface Placed {
  stage: Stage;
  y: number;
}

export function Timeline({
  derived: d,
  runId,
  focusId,
}: {
  derived: DerivedRun;
  runId: string;
  focusId: string | null;
}) {
  const evs = d.stages;
  const prop = d.proportional;

  let placed: Placed[] = [];
  let railHeight = 0;
  if (prop && d.t0 != null && d.t1 != null) {
    const span = Math.max(1, d.t1 - d.t0);
    const H = Math.max(360, evs.length * 30);
    // Sentinel chosen so an unstamped stage that is *also the first event on
    // the rail* (no real preceding position to inherit) lands at y=0 instead
    // of a negative offset that pokes up into the panel header above the
    // rail - the fallback `lastY + 26` must resolve to 0 when there is
    // nothing before it yet.
    let lastY = -26;
    const rail: Placed[] = [];
    for (const s of evs) {
      let y = s.at ? ((Date.parse(s.at) - d.t0!) / span) * (H - 20) : lastY + 26;
      if (y < lastY + 24) {
        y = lastY + 24;
      }
      lastY = y;
      rail.push({ stage: s, y });
    }
    placed = rail;
    railHeight = lastY + 30;
  } else {
    placed = evs.map((s, i) => ({ stage: s, y: i * 27 }));
    railHeight = evs.length * 27 + 14;
  }

  return (
    <section className="pnl tl-host">
      <div className="pnl-hd">
        <h2>Timeline</h2>
        <div className="rd">
          <span className="lbl">{d.stages.length} stages</span>
        </div>
      </div>
      <div className="pnl-bd tl">
        {prop ? (
          <div className="tl-mode">
            <StatusBadge status="pass" text="real times" />
            <p>
              Spacing is proportional to the real gaps between the {d.timedCount} recorded{" "}
              <code>at</code> stamps. Total wall clock{" "}
              {d.durationMs == null ? "?" : Math.round(d.durationMs / 1000)}s.
            </p>
          </div>
        ) : (
          <div className="tl-mode est">
            <GapBadge text="times not recorded" />
            <p>
              This run wrote an <code>at</code> stamp for only {d.timedCount} of its{" "}
              {d.stages.length} stages, so this rail shows recorded order, not elapsed time. Nothing
              here is interpolated.
            </p>
          </div>
        )}
        <div className="tl-rail" style={{ height: railHeight }}>
          <span className={`tl-line${prop ? "" : " est"}`} />
          {placed.map((p, k) => {
            const s = p.stage;
            const prevP = k > 0 ? placed[k - 1] : null;
            const gapMs =
              prop && prevP?.stage.at && s.at
                ? Date.parse(s.at) - Date.parse(prevP.stage.at)
                : null;
            return (
              <div key={s.id}>
                {gapMs != null && gapMs >= 60_000 && (
                  <span className="tl-gap" style={{ top: p.y - 9 }}>
                    {shortDur(gapMs)}
                  </span>
                )}
                <div
                  className="tl-ev"
                  data-t={s.type}
                  data-st={s.status}
                  data-stage={s.id}
                  data-sel={focusId === s.id ? "1" : "0"}
                  style={{ top: p.y }}
                >
                  <span className="dot" />
                  <span className={`clk ${s.at ? "num" : "none"}`}>
                    {s.at ? fmtClock(s.at) : "no time"}
                  </span>
                  <Link href={`/runs/${runId}?stage=${s.id}`}>{s.label}</Link>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

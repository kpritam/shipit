import Link from "next/link";
import { SCORE_KEYS } from "@/lib/constants";
import { buildUnits, fmtClock } from "@/lib/derive";
import type { DerivedRun, LedgerUnit } from "@/lib/derive";
import { GapBadge, LensChip, StatusBadge, WarnBadge } from "@/components/badges";
import { Expandable } from "@/components/expandable";
import { useGraphPeek } from "./graph-peek";

/** Ported from `renderLedger()` / `unitCycle()` / `unitCatch()` /
 * `unitEvidence()` / `mfCard()` / `rsCard()` / `cycScores()`. */

interface MustFixItem {
  file?: string;
  summary?: string;
  raised_by?: string[];
}
interface Resolution {
  item?: string;
  action?: string;
  detail?: string;
  evidence?: string;
}

function CycScores({
  scores,
  prev,
}: {
  scores: Record<string, number> | undefined;
  prev: Record<string, number> | null;
}) {
  return (
    <div className="cyc-sc">
      {SCORE_KEYS.map((sk) => {
        const v = scores?.[sk.k] ?? 0;
        const p = prev ? prev[sk.k] : null;
        let dd: "up" | "dn" | undefined;
        if (p != null) {
          if (v > p) {
            dd = "up";
          } else if (v < p) {
            dd = "dn";
          }
        }
        const glyph = dd === "up" ? "▲" : dd === "dn" ? "▼" : null;
        return (
          <d key={sk.k}>
            <span className="lbl">{sk.abbr}</span>
            <v className="num">
              {v.toFixed(2)}
              {glyph && <u data-d={dd}>{glyph}</u>}
            </v>
          </d>
        );
      })}
    </div>
  );
}

function MfCard({ item, n, peekStageId }: { item: MustFixItem; n: number; peekStageId?: string }) {
  const { setPeek } = useGraphPeek();
  return (
    <div
      className="mf"
      onMouseEnter={peekStageId ? () => setPeek(peekStageId) : undefined}
      onMouseLeave={peekStageId ? () => setPeek(null) : undefined}
    >
      <div className="mf-top">
        <span className="mf-n">{n}</span>
        <code className="mf-file">{(item.file ?? "").split("/").pop()}</code>
        {(item.raised_by ?? []).map((l) => (
          <LensChip key={l} name={l} />
        ))}
      </div>
      <Expandable text={item.summary} limit={165} />
    </div>
  );
}

export function RsCard({
  res,
  n,
  peekStageId,
}: {
  res: Resolution;
  n: number;
  peekStageId?: string;
}) {
  const { setPeek } = useGraphPeek();
  return (
    <div
      className="rs"
      onMouseEnter={peekStageId ? () => setPeek(peekStageId) : undefined}
      onMouseLeave={peekStageId ? () => setPeek(null) : undefined}
    >
      <div className="rs-top">
        <span className="mf-n">{n}</span>
        <StatusBadge status="pass" text={res.action ?? "fixed"} />
        <span className="mf-file">{res.item}</span>
      </div>
      <Expandable text={res.detail} limit={165} />
      {res.evidence && (
        <div className="ev">
          <b>evidence</b>
          {res.evidence}
        </div>
      )}
    </div>
  );
}

function MustFixPairs({
  mustFix,
  resolutions,
  n,
  rationale,
  judgeStageId,
  fixStageId,
}: {
  mustFix: MustFixItem[];
  resolutions: Resolution[];
  n: number;
  rationale?: string;
  judgeStageId?: string;
  fixStageId?: string;
}) {
  return (
    <>
      <div className="pairs">
        <div className="ph">judge says</div>
        <div className="gut" />
        <div className="ph r">fix did</div>
        {Array.from({ length: n }).flatMap((_, i) => [
          <div key={`mf-${i}`}>
            {mustFix[i] ? <MfCard item={mustFix[i]!} n={i + 1} peekStageId={judgeStageId} /> : null}
          </div>,
          <div className="gut" key={`gut-${i}`}>
            <span className="arw" aria-hidden="true">
              →
            </span>
          </div>,
          <div key={`rs-${i}`}>
            {resolutions[i] ? (
              <RsCard res={resolutions[i]!} n={i + 1} peekStageId={fixStageId} />
            ) : null}
          </div>,
        ])}
      </div>
      {rationale && (
        <div className="rat">
          <span className="lbl">judge rationale</span>
          <Expandable text={rationale} limit={210} />
        </div>
      )}
    </>
  );
}

function NothingBlocking({
  rationale,
  deferredExamples,
  deferredCount,
}: {
  rationale?: string;
  deferredExamples?: string[];
  deferredCount?: number;
}) {
  return (
    <>
      <div className="sec">
        <h4>
          nothing blocking <b>must-fix 0</b>
        </h4>
        {rationale && <Expandable text={rationale} limit={260} />}
      </div>
      {deferredExamples?.length ? (
        <div className="sec" style={{ marginTop: 9 }}>
          <h4>
            left for a human <b>{deferredCount}</b>
          </h4>
          <ul className="defl">
            {deferredExamples.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </>
  );
}

function CycleCard({
  unit,
  runId,
  live,
  gateCommand,
}: {
  unit: LedgerUnit & { kind: "cycle" };
  runId: string;
  live: boolean;
  gateCommand: string;
}) {
  const j = unit.judge;
  const det = j.detail ?? {};
  const pass = !!det.pass;
  const mustFix: MustFixItem[] = det.must_fix ?? [];
  const resolutions: Resolution[] = unit.fix ? (unit.fix.detail?.resolutions ?? []) : [];
  const n = Math.max(mustFix.length, resolutions.length);
  const stageIds = [j.id, unit.fix?.id, unit.gate?.id].filter(Boolean).join(" ");

  return (
    <article
      className="cyc"
      data-v={pass ? "pass" : "fail"}
      data-stages={stageIds}
      data-live={live ? "1" : "0"}
    >
      <div className="cyc-hd">
        <span className="cyc-n">cycle {unit.cycle}</span>
        <StatusBadge status={pass ? "pass" : "fail"} text={pass ? "judge pass" : "judge fail"} />
        {unit.fix && <StatusBadge status="pass" text={`fix ${resolutions.length}`} />}
        <span className="clk">{j.at ? fmtClock(j.at) : "no time"}</span>
        <Link className="zoom" href={`/runs/${runId}?stage=${j.id}`}>
          focus
        </Link>
      </div>
      <CycScores scores={det.scores} prev={unit.prevScores} />
      <div className="cyc-body">
        {mustFix.length ? (
          <MustFixPairs
            mustFix={mustFix}
            resolutions={resolutions}
            n={n}
            rationale={det.rationale}
            judgeStageId={j.id}
            fixStageId={unit.fix?.id}
          />
        ) : (
          <NothingBlocking
            rationale={det.rationale}
            deferredExamples={det.deferred_examples}
            deferredCount={det.deferred_count}
          />
        )}
      </div>
      <div className="cyc-foot">
        <span className="lbl">deferred</span>
        <v>{det.deferred_count ?? 0}</v>
        <span className="lbl">dropped</span>
        <v>{det.dropped_count ?? 0}</v>
        {unit.gate && <StatusBadge status="pass" text={`gate ${gateCommand}`} />}
      </div>
    </article>
  );
}

function CatchCard({
  unit,
  runId,
  live,
  gateCommand,
}: {
  unit: LedgerUnit & { kind: "catch" };
  runId: string;
  live: boolean;
  gateCommand: string;
}) {
  const v = unit.verify;
  const det = v.detail ?? {};
  const resolutions: Resolution[] = unit.fix ? (unit.fix.detail?.resolutions ?? []) : [];
  const stageIds = [v.id, unit.fix?.id, unit.gate?.id, unit.after?.id].filter(Boolean).join(" ");
  const { setPeek } = useGraphPeek();

  return (
    <article className="cyc" data-v="catch" data-stages={stageIds} data-live={live ? "1" : "0"}>
      <div className="cyc-hd">
        <span className="cyc-n">verify catch</span>
        <WarnBadge text="after judge pass" />
        <span className="clk">{v.at ? fmtClock(v.at) : "no time"}</span>
        <Link className="zoom" href={`/runs/${runId}?stage=${v.id}`}>
          focus
        </Link>
      </div>
      <div className="cyc-sc">
        <d className="wide">
          <span className="lbl">why it matters</span>
          <v className="prose">
            the judge had deferred this item as a human ruling; driving the real gate turned it into
            a hard stop
          </v>
        </d>
      </div>
      <div className="cyc-body">
        <div className="pairs">
          <div className="ph">verify caught</div>
          <div className="gut" />
          <div className="ph r">fix did</div>
          <div
            className="mf"
            style={{ borderColor: "oklch(0.828 0.152 78 / .45)" }}
            onMouseEnter={() => setPeek(v.id)}
            onMouseLeave={() => setPeek(null)}
          >
            <div className="mf-top">
              <span className="mf-n" style={{ background: "var(--warn)" }}>
                !
              </span>
              <StatusBadge status="fail" text="verify fail" />
              {det.evidenceGap && <GapBadge text="artifact missing" />}
            </div>
            <Expandable text={det.findingSummary ?? v.summary} limit={165} />
          </div>
          <div className="gut">
            <span className="arw" aria-hidden="true">
              →
            </span>
          </div>
          <div>
            {resolutions[0] ? (
              <RsCard res={resolutions[0]} n={1} peekStageId={unit.fix?.id} />
            ) : null}
          </div>
        </div>
        {unit.after && (
          <div className="rat">
            <span className="lbl">re-verify</span>
            <div style={{ display: "flex", alignItems: "center", gap: 7, marginTop: 3 }}>
              <StatusBadge status="pass" text="verify attempt 2" />
              {unit.after.detail?.evidenceGap && <GapBadge text="inferred from next stage" />}
            </div>
            <Expandable text={unit.after.detail?.note ?? unit.after.summary} limit={999} />
          </div>
        )}
      </div>
      <div className="cyc-foot">
        {unit.gate && <StatusBadge status="pass" text={`gate ${gateCommand}`} />}
        <span className="lbl">then</span>
        <v>pr opened</v>
      </div>
    </article>
  );
}

function EvidenceCard({
  unit,
  runId,
  live,
}: {
  unit: LedgerUnit & { kind: "evidence" };
  runId: string;
  live: boolean;
}) {
  const v = unit.verify;
  const det = v.detail ?? {};
  const sv: { criterion?: string; observed?: string }[] = det.sample_verdicts ?? [];
  return (
    <article className="cyc" data-v="evid" data-stages={v.id} data-live={live ? "1" : "0"}>
      <div className="cyc-hd">
        <span className="cyc-n">verify evidence</span>
        <StatusBadge status="pass" text="clean first pass" />
        <span className="clk">{v.at ? fmtClock(v.at) : "no time"}</span>
        <Link className="zoom" href={`/runs/${runId}?stage=${v.id}`}>
          focus
        </Link>
      </div>
      <div className="cyc-sc">
        <d>
          <span className="lbl">criteria proven</span>
          <v className="num" style={{ color: "var(--pass)" }}>
            {det.criteria_proven ?? 0} / {det.criteria_total ?? 0}
          </v>
        </d>
        <d>
          <span className="lbl">doctor</span>
          <v>{det.doctor_ok ? "ok" : "n/a"}</v>
        </d>
        <d>
          <span className="lbl">method</span>
          <v style={{ fontSize: 11 }}>real instance + psql</v>
        </d>
      </div>
      <div className="cyc-body">
        <div className="sec">
          <h4>
            sampled verdicts{" "}
            <b>
              {sv.length} of {det.criteria_total ?? 0}
            </b>
          </h4>
          <ul className="crit">
            {sv.map((s) => (
              <li key={`${s.criterion ?? ""}::${s.observed ?? ""}`}>
                <b>{s.criterion}</b>
                <p>{s.observed}</p>
              </li>
            ))}
          </ul>
        </div>
        <div className="rat">
          <span className="lbl">method note</span>
          <Expandable text={det.notes} limit={200} />
        </div>
      </div>
      <div className="cyc-foot">
        <StatusBadge status="pass" text="teardown clean" />
      </div>
    </article>
  );
}

export function Ledger({
  derived: d,
  runId,
  focusId,
}: {
  derived: DerivedRun;
  runId: string;
  focusId: string | null;
}) {
  const units = buildUnits(d);
  return (
    <section
      className="pnl ledger a-ledger"
      data-dim={focusId ? "1" : "0"}
      style={{ maxHeight: 374 }}
    >
      <div className="pnl-hd">
        <h2>Judge → fix → re-review ledger</h2>
        <div className="rd">
          <span className="lbl">
            {d.judges.length} judge cycles
            {d.verifyFail ? " + 1 verify catch" : " + verify evidence"}
          </span>
        </div>
      </div>
      <div className="ledger-strip">
        {units.map((u) => {
          const stageIds =
            u.kind === "cycle"
              ? [u.judge.id, u.fix?.id, u.gate?.id]
              : u.kind === "catch"
                ? [u.verify.id, u.fix?.id, u.gate?.id, u.after?.id]
                : [u.verify.id];
          const isLive = focusId != null && stageIds.filter(Boolean).includes(focusId);
          const key = u.kind === "cycle" ? `cycle-${u.cycle}` : u.kind;
          if (u.kind === "cycle") {
            return (
              <CycleCard
                key={key}
                unit={u}
                runId={runId}
                live={isLive}
                gateCommand={d.run.gateCommand}
              />
            );
          }
          if (u.kind === "catch") {
            return (
              <CatchCard
                key={key}
                unit={u}
                runId={runId}
                live={isLive}
                gateCommand={d.run.gateCommand}
              />
            );
          }
          return <EvidenceCard key={key} unit={u} runId={runId} live={isLive} />;
        })}
      </div>
    </section>
  );
}

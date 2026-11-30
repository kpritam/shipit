import Link from "next/link";
import { SCORE_KEYS } from "@/lib/constants";
import {
  buildUnits,
  evidenceLabel,
  fmtClock,
  fmtScore,
  outcomeLabel,
  judgeVerdict,
} from "@/lib/derive";
import type { DerivedRun, LedgerUnit } from "@/lib/derive";
import type { Stage } from "@/lib/schema";
import { GapBadge, LensChip, NotRecorded, StatusBadge, WarnBadge } from "@/components/badges";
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
  id?: string;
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
        const v = scores?.[sk.k];
        const p = prev ? prev[sk.k] : null;
        let dd: "up" | "dn" | undefined;
        if (v != null && p != null) {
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
              {fmtScore(v) ?? <NotRecorded />}
              {glyph && <u data-d={dd}>{glyph}</u>}
            </v>
          </d>
        );
      })}
    </div>
  );
}

/** A gate stage's own verdict as a badge: pass, fail, or "info" when its
 * artifact was never recorded - never assumed to have passed. */
function GateBadge({ gate, command }: { gate: Stage; command: string }) {
  return (
    <StatusBadge
      status={gate.status === "pass" || gate.status === "fail" ? gate.status : "info"}
      text={`gate ${command || "not recorded"}`}
    />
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
        <span className="mf-file">{res.item ?? res.id}</span>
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
  const verdict = judgeVerdict(j);
  const running = j.status === "running";
  const judgeGap = !!det.evidenceGap;
  const mustFix: MustFixItem[] = det.must_fix ?? [];
  const resolutions: Resolution[] = unit.fix ? (unit.fix.detail?.resolutions ?? []) : [];
  const n = Math.max(mustFix.length, resolutions.length);
  const stageIds = [j.id, unit.fix?.id, unit.gate?.id].filter(Boolean).join(" ");

  return (
    <article
      className="cyc"
      data-v={verdict ?? "pending"}
      data-stages={stageIds}
      data-live={live ? "1" : "0"}
    >
      <div className="cyc-hd">
        <span className="cyc-n">cycle {unit.cycle}</span>
        {running ? (
          <StatusBadge status="running" text="judge running" />
        ) : judgeGap || !verdict ? (
          <GapBadge text="judge not recorded" />
        ) : (
          <StatusBadge status={verdict} text={`judge ${verdict}`} />
        )}
        {unit.fix && <StatusBadge status="pass" text={`fix ${resolutions.length}`} />}
        <span className="clk">{j.at ? fmtClock(j.at) : "no time"}</span>
        <Link className="zoom" href={`/runs/${runId}?stage=${j.id}`}>
          focus
        </Link>
      </div>
      <CycScores scores={det.scores} prev={unit.prevScores} />
      <div className="cyc-body">
        {running ? (
          <p className="pnl-note">The judge is still running. No verdict yet.</p>
        ) : mustFix.length ? (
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
        <v>{running ? "—" : judgeGap ? <NotRecorded /> : (det.deferred_count ?? 0)}</v>
        <span className="lbl">dropped</span>
        <v>{running ? "—" : judgeGap ? <NotRecorded /> : (det.dropped_count ?? 0)}</v>
        {unit.gate && <GateBadge gate={unit.gate} command={gateCommand} />}
      </div>
    </article>
  );
}

interface VerdictRow {
  criterion?: string;
  verdict?: string;
  observed?: string;
}

function CatchCard({
  unit,
  runId,
  live,
  gateCommand,
  runStatus,
  judgeVerdict,
}: {
  unit: LedgerUnit & { kind: "catch" };
  runId: string;
  live: boolean;
  gateCommand: string;
  runStatus: string;
  judgeVerdict: "pass" | "fail" | null;
}) {
  const v = unit.verify;
  const det = v.detail ?? {};
  const resolutions: Resolution[] = unit.fix ? (unit.fix.detail?.resolutions ?? []) : [];
  const stageIds = [v.id, unit.fix?.id, unit.gate?.id, unit.after?.id].filter(Boolean).join(" ");
  const { setPeek } = useGraphPeek();
  const verdicts: VerdictRow[] = det.verdicts ?? [];
  const refuted = verdicts.filter((x) => x.verdict === "refuted");
  const unproven = verdicts.filter((x) => x.verdict === "unproven");
  const lead = refuted[0] ?? unproven[0];
  const caught = lead
    ? `${lead.criterion ?? "a criterion"}: ${lead.observed ?? "no observation recorded"}${
        refuted.length + unproven.length > 1
          ? ` (+${refuted.length + unproven.length - 1} more)`
          : ""
      }`
    : (det.findingSummary ?? v.summary);
  const afterAttempt = unit.after?.attempt?.replace(/^a/, "");

  return (
    <article className="cyc" data-v="catch" data-stages={stageIds} data-live={live ? "1" : "0"}>
      <div className="cyc-hd">
        <span className="cyc-n">verify catch</span>
        {judgeVerdict ? (
          <WarnBadge text={`after judge ${judgeVerdict}`} />
        ) : (
          <GapBadge text="judge not recorded" />
        )}
        <span className="clk">{v.at ? fmtClock(v.at) : "no time"}</span>
        <Link className="zoom" href={`/runs/${runId}?stage=${v.id}`}>
          focus
        </Link>
      </div>
      <div className="cyc-sc">
        <d>
          <span className="lbl">refuted</span>
          <v className="num">{det.verdicts ? refuted.length : <NotRecorded />}</v>
        </d>
        <d>
          <span className="lbl">unproven</span>
          <v className="num">{det.verdicts ? unproven.length : <NotRecorded />}</v>
        </d>
        <d>
          <span className="lbl">criteria</span>
          <v className="num">{det.verdicts ? verdicts.length : <NotRecorded />}</v>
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
            <Expandable text={caught} limit={165} />
          </div>
          <div className="gut">
            <span className="arw" aria-hidden="true">
              →
            </span>
          </div>
          <div>
            {resolutions[0] ? (
              <RsCard res={resolutions[0]} n={1} peekStageId={unit.fix?.id} />
            ) : (
              <GapBadge text="fix not recorded" />
            )}
          </div>
        </div>
        {unit.after && (
          <div className="rat">
            <span className="lbl">re-verify</span>
            <div style={{ display: "flex", alignItems: "center", gap: 7, marginTop: 3 }}>
              <StatusBadge
                status="pass"
                text={afterAttempt ? `verify attempt ${afterAttempt}` : "verify passed"}
              />
              {unit.after.detail?.evidenceGap && <GapBadge text="inferred from next stage" />}
            </div>
            <Expandable text={unit.after.detail?.note ?? unit.after.summary} limit={999} />
          </div>
        )}
      </div>
      <div className="cyc-foot">
        {unit.gate && <GateBadge gate={unit.gate} command={gateCommand} />}
        <span className="lbl">then</span>
        <v>{outcomeLabel(runStatus)}</v>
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
  const hasVerdicts = det.verdicts != null;
  const evidence = evidenceLabel(det.evidence_dir);
  const notes = typeof det.notes === "string" ? det.notes.trim() : "";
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
          {hasVerdicts ? (
            <v className="num" style={{ color: "var(--pass)" }}>
              {det.criteria_proven ?? 0} / {det.criteria_total ?? 0}
            </v>
          ) : (
            <v>
              <NotRecorded />
            </v>
          )}
        </d>
        <d>
          <span className="lbl">doctor</span>
          <v>
            {det.doctor_ok === true ? (
              "ok"
            ) : det.doctor_ok === false ? (
              <span style={{ color: "var(--fail)" }}>failed</span>
            ) : (
              <NotRecorded />
            )}
          </v>
        </d>
        <d>
          <span className="lbl">evidence dir</span>
          <v style={{ fontSize: 11 }} title={det.evidence_dir ?? undefined}>
            {evidence ?? <NotRecorded />}
          </v>
        </d>
      </div>
      <div className="cyc-body">
        <div className="sec">
          <h4>
            sampled verdicts{" "}
            <b>{hasVerdicts ? `${sv.length} of ${det.criteria_total ?? 0}` : <NotRecorded />}</b>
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
          {notes ? <Expandable text={notes} limit={200} /> : <GapBadge text="not recorded" />}
        </div>
      </div>
      <div className="cyc-foot">
        {det.passed === true ? (
          <StatusBadge status="pass" text="verify passed" />
        ) : det.passed === false ? (
          <StatusBadge status="fail" text="verify failed" />
        ) : (
          <GapBadge text="verify result not recorded" />
        )}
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
            {d.judges.length} judge cycle{d.judges.length === 1 ? "" : "s"}
            {units.some((u) => u.kind === "catch")
              ? " + 1 verify catch"
              : units.some((u) => u.kind === "evidence")
                ? " + verify evidence"
                : ""}
          </span>
        </div>
      </div>
      <div className="ledger-strip">
        {units.length === 0 && (
          <div className="fmix-gap">
            <GapBadge text="nothing to show" />
            <p>This run recorded no judge cycle and no verify stage, so there is no ledger.</p>
          </div>
        )}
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
                runStatus={d.run.status}
                judgeVerdict={
                  d.finalJudge?.status === "pass" || d.finalJudge?.status === "fail"
                    ? d.finalJudge.status
                    : null
                }
              />
            );
          }
          return <EvidenceCard key={key} unit={u} runId={runId} live={isLive} />;
        })}
      </div>
    </section>
  );
}

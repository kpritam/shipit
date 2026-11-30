import * as React from "react";
import Link from "next/link";
import { PHASES, TAG_COLOR, TYPE_NAME, TYPE_TAG } from "@/lib/constants";
import { fmtClock, shortDur, judgeVerdict } from "@/lib/derive";
import type { DerivedRun } from "@/lib/derive";
import { reviewLensKey } from "@/lib/schema";
import type { Stage } from "@/lib/schema";
import { GapBadge, LensChip, SevBadge, StatusBadge } from "@/components/badges";
import { Expandable } from "@/components/expandable";
import { RsCard } from "./ledger";

/** Ported from `renderInspector()` / `inspectorBody()` / `diffViewer()` /
 * `kvBlock()` / `filesList()` / `sec()`. Docked (inserted at the top of the
 * right column), not a modal - the caller controls the docking. */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type StageDetail = any;

function Sec({
  title,
  count,
  children,
}: {
  title: string;
  count?: number;
  children: React.ReactNode;
}) {
  return (
    <div className="sec">
      <h4>
        {title} {count != null && <b>{count}</b>}
      </h4>
      {children}
    </div>
  );
}

function KvBlock({ pairs }: { pairs: [string, React.ReactNode][] }) {
  const shown = pairs.filter(([, v]) => v != null && v !== "");
  if (!shown.length) {
    return null;
  }
  return (
    <dl className="kv">
      {shown.map(([k, v]) => (
        <React.Fragment key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </React.Fragment>
      ))}
    </dl>
  );
}

function FilesList({ files }: { files: string[] }) {
  return (
    <ul className="files">
      {files.map((f, i) => {
        const isTest = /(^|\/)test|Test\.java|IT\.java/.test(f);
        const m = /\((\d+) tests?\)/.exec(f);
        const name = m ? f.replace(/\s*\(\d+ tests?\)/, "") : f;
        return (
          <li key={f} data-n={i + 1} data-test={isTest ? "1" : undefined}>
            {name}
            {m && <em> {m[1]} tests</em>}
          </li>
        );
      })}
    </ul>
  );
}

interface Deviation {
  file?: string;
  what?: string;
  why?: string;
  test?: string;
  kind?: string;
  level?: string;
}

function FilesTouchedSection({ files }: { files?: string[] }) {
  if (!files || files.length === 0) {
    return null;
  }
  return (
    <Sec title="files touched" count={files.length}>
      <FilesList files={files} />
    </Sec>
  );
}

function TestsWrittenSection({ tests }: { tests: StageDetail }) {
  if (typeof tests !== "number") {
    return null;
  }
  return (
    <Sec title="tests written">
      <div className="box">
        <span className="num" style={{ fontSize: 18, fontWeight: 600 }}>
          {tests}
        </span>{" "}
        <span className="lbl">test methods recorded for this stage</span>
      </div>
    </Sec>
  );
}

function DiffSummarySection({ summary }: { summary: StageDetail }) {
  if (typeof summary !== "string" || !summary) {
    return null;
  }
  return (
    <Sec title="what the diff does">
      <div className="box">
        <Expandable text={summary} limit={320} />
      </div>
    </Sec>
  );
}

function DeviationsSection({ deviations }: { deviations?: string[] }) {
  if (!deviations || deviations.length === 0) {
    return null;
  }
  return (
    <Sec title="deviations from the plan" count={deviations.length}>
      <ul className="dev">
        {deviations.map((x) => (
          <li key={x}>
            <div>
              <Expandable text={x} limit={150} />
            </div>
          </li>
        ))}
      </ul>
    </Sec>
  );
}

function ResolutionsSection({
  resolutions,
}: {
  resolutions?: {
    item?: string;
    id?: string;
    action?: string;
    detail?: string;
    evidence?: string;
  }[];
}) {
  if (!resolutions || resolutions.length === 0) {
    return null;
  }
  return (
    <Sec title="resolutions" count={resolutions.length}>
      {resolutions.map((r, i) => (
        <RsCard key={r.item ?? r.id ?? JSON.stringify(r)} res={r} n={i + 1} />
      ))}
    </Sec>
  );
}

function RemovedSection({ removed }: { removed?: Deviation[] }) {
  if (!removed || removed.length === 0) {
    return null;
  }
  return (
    <Sec title="removed" count={removed.length}>
      <ul className="rmv">
        {removed.map((x) => (
          <li key={x.file ?? x.test ?? JSON.stringify(x)}>
            <div className="hd">
              {x.kind && <span className="kind">{x.kind}</span>}
              {x.level && <span className="kind">{x.level}</span>}
              <code>{x.file ?? x.test}</code>
            </div>
            <Expandable text={x.what ?? x.why} limit={220} />
          </li>
        ))}
      </ul>
    </Sec>
  );
}

function LeftAloneSection({ leftAlone }: { leftAlone?: { file?: string; why?: string }[] }) {
  if (!leftAlone || leftAlone.length === 0) {
    return null;
  }
  return (
    <Sec title="deliberately left alone" count={leftAlone.length}>
      <ul className="rmv">
        {leftAlone.map((x) => (
          <li key={x.file ?? JSON.stringify(x)}>
            <div className="hd">
              <span className="kind">kept</span>
              <code>{x.file}</code>
            </div>
            <Expandable text={x.why} limit={220} />
          </li>
        ))}
      </ul>
    </Sec>
  );
}

function KeptExamplesSection({ keptExamples }: { keptExamples?: string[] }) {
  if (!keptExamples || keptExamples.length === 0) {
    return null;
  }
  return (
    <Sec title="kept, and why" count={keptExamples.length}>
      <ul className="defl">
        {keptExamples.map((x) => (
          <li key={x}>{x}</li>
        ))}
      </ul>
    </Sec>
  );
}

function DiffViewer({ t }: { t: Record<string, unknown> }) {
  const changedFiles =
    (t.changed_files as string[] | undefined) ?? (t.files as string[] | undefined);
  const removed = t.removed as Deviation[] | undefined;
  const leftAlone = t.left_alone as { file?: string; why?: string }[] | undefined;
  const keptExamples = t.kept_examples as string[] | undefined;
  const deviations = t.deviations as string[] | undefined;
  const resolutions = t.resolutions as
    | { item?: string; action?: string; detail?: string; evidence?: string }[]
    | undefined;

  return (
    <>
      <FilesTouchedSection files={changedFiles} />
      <TestsWrittenSection tests={t.tests} />
      <DiffSummarySection summary={t.diff_summary} />
      <DeviationsSection deviations={deviations} />
      <ResolutionsSection resolutions={resolutions} />
      <RemovedSection removed={removed} />
      <LeftAloneSection leftAlone={leftAlone} />
      <KeptExamplesSection keptExamples={keptExamples} />
    </>
  );
}

function EvidenceGapBox({ t }: { t: StageDetail }) {
  if (!t.evidenceGap) {
    return null;
  }
  return (
    <div className="gapbox">
      <GapBadge text="stage artifact not retained" />
      <p className="txt">{t.note ?? ""}</p>
      {t.findingSummary && (
        <div className="ev">
          <b>what survived</b>
          {t.findingSummary}
        </div>
      )}
    </div>
  );
}

function SetupBody({ t }: { t: StageDetail }) {
  return (
    <>
      <KvBlock
        pairs={[
          [
            "baseline",
            t.baseline_passed == null ? (
              <GapBadge key="baseline" text="not recorded" />
            ) : t.baseline_passed ? (
              <StatusBadge key="baseline" status="pass" text="green" />
            ) : (
              <StatusBadge key="baseline" status="fail" text="red" />
            ),
          ],
          ["sizing", <b key="size">{t.size}</b>],
        ]}
      />
      <Sec title="why that size">
        <div className="box">
          <Expandable text={t.size_reason} limit={240} />
        </div>
      </Sec>
      <Sec title="repo notes the run recorded">
        <div className="box">
          <Expandable text={t.repo_notes} limit={260} />
        </div>
      </Sec>
    </>
  );
}

/** /shipit-followup's collect stage: what the PR looked like when the run began. */
function CollectBody({ t }: { t: StageDetail }) {
  const comments: {
    id?: string;
    author?: string;
    body?: string;
    file?: string;
    resolved?: boolean;
  }[] = t.comments ?? [];
  return (
    <>
      <KvBlock
        pairs={[
          ["branch", t.on_branch ? <code key="b">{t.on_branch}</code> : null],
          ["base", t.base_branch ? <code key="ba">{t.base_branch}</code> : null],
          ["pr state", t.pr_state],
          [
            "working tree",
            t.tree_clean == null ? null : t.tree_clean ? (
              <StatusBadge key="tree" status="pass" text="clean" />
            ) : (
              <StatusBadge key="tree" status="fail" text="dirty" />
            ),
          ],
          ["blocked", t.blocked_reason],
        ]}
      />
      {t.comments && (
        <Sec title="comments on the pull request" count={comments.length}>
          <ul className="defl">
            {comments.map((c, i) => (
              <li key={c.id ?? i}>
                {c.author ? `${c.author}: ` : ""}
                {c.body}
                {c.resolved ? " (resolved)" : ""}
              </li>
            ))}
          </ul>
        </Sec>
      )}
    </>
  );
}

/** /shipit-followup's triage stage: what each comment was judged to ask for. */
function TriageBody({ t }: { t: StageDetail }) {
  const items: { id?: string; kind?: string; ask?: string; change?: string; evidence?: string }[] =
    t.items ?? [];
  return (
    <>
      {t.summary && (
        <Sec title="triage summary">
          <div className="box">
            <Expandable text={t.summary} limit={400} />
          </div>
        </Sec>
      )}
      {t.items && (
        <Sec title="comments, by what they ask" count={items.length}>
          <ul className="defl">
            {items.map((i, n) => (
              <li key={i.id ?? n}>
                <b>{i.kind ?? "unclassified"}</b> — {i.ask}
              </li>
            ))}
          </ul>
        </Sec>
      )}
    </>
  );
}

/** /shipit-followup's publish stage: the push and the replies it posted. */
function PublishBody({ t }: { t: StageDetail }) {
  return (
    <>
      <KvBlock
        pairs={[
          [
            "push",
            t.pushed == null ? null : t.pushed ? (
              <StatusBadge key="push" status="pass" text="pushed" />
            ) : (
              <StatusBadge key="push" status="info" text="nothing pushed" />
            ),
          ],
          ["commit", t.commit_sha ? <code key="c">{t.commit_sha}</code> : null],
          [
            "replies posted",
            t.replies_posted == null ? null : (
              <span className="num" key="r">
                {t.replies_posted}
              </span>
            ),
          ],
        ]}
      />
      {t.failures?.length ? (
        <Sec title="failures" count={t.failures.length}>
          <ul className="defl">
            {t.failures.map((f: string) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
        </Sec>
      ) : null}
    </>
  );
}

function PlanBody({ t }: { t: StageDetail }) {
  return (
    <>
      {t.tasks && (
        <Sec title="planned tasks" count={t.tasks.length}>
          <ul className="tasks">
            {t.tasks.map((x: { id?: string; title?: string; note?: string }) => (
              <li key={x.id ?? x.title ?? JSON.stringify(x)}>
                <b>
                  <s>{x.id}</s>
                  {x.title}
                </b>
                <Expandable text={x.note} limit={200} />
              </li>
            ))}
          </ul>
        </Sec>
      )}
      {t.notes && (
        <Sec title="plan artifact">
          <div className="box">
            <Expandable text={t.notes} limit={400} />
          </div>
        </Sec>
      )}
    </>
  );
}

function GateBody({ t, s }: { t: StageDetail; s: Stage }) {
  return (
    <>
      <KvBlock
        pairs={[
          ["command", <code key="cmd">{t.command}</code>],
          [
            "result",
            t.passed ? (
              <StatusBadge key="result" status="pass" text="exit 0" />
            ) : (
              <StatusBadge key="result" status="fail" text="failed" />
            ),
          ],
          ["gating", <code key="target">{s.target}</code>],
        ]}
      />
      <p className="pnl-note">
        A gate is the run driving the repo&apos;s own build command. It never reports a partial
        pass: either <code>{t.command}</code> exits 0 or the stage before it goes back for another
        attempt.
      </p>
    </>
  );
}

function LensFindingsSection({ derived: d, s }: { derived: DerivedRun; s: Stage }) {
  const lenses = d.run.reviewLenses[reviewLensKey(s.cycle)];
  if (!lenses) {
    return null;
  }
  const total = lenses.reduce((a, l) => a + (l.findings?.length ?? 0), 0);
  return (
    <Sec title="raw lens findings this cycle" count={total}>
      {lenses.map((L, li) => (
        <div className="box" style={{ marginBottom: 6 }} key={li}>
          <div style={{ display: "flex", alignItems: "center", gap: 7, marginBottom: 6 }}>
            <span className="lens">{L.lens} lens</span>
            <span className="lbl">{L.findings?.length ?? 0} findings</span>
          </div>
          <ul className="rmv">
            {(L.findings ?? []).map((f, fi) => (
              <li key={fi}>
                <div className="hd">
                  <SevBadge sev={f.severity ?? "unknown"} />
                  <code>{(f.file ?? "").split("/").pop()}</code>
                </div>
                <Expandable text={f.what} limit={190} />
                <div className="ev" style={{ color: "var(--ink-2)" }}>
                  <b>suggested fix</b>
                  {f.fix}
                </div>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </Sec>
  );
}

function JudgeBody({ t, derived: d, s }: { t: StageDetail; derived: DerivedRun; s: Stage }) {
  const verdict = judgeVerdict(s);
  return (
    <>
      <div className="box" style={{ display: "flex", flexDirection: "column", gap: 7 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {verdict ? (
            <>
              <StatusBadge
                status={verdict}
                text={verdict === "pass" ? "cycle passed" : "sent back"}
              />
              <span className="lbl">
                {(t.must_fix ?? []).length} must-fix &middot; {t.deferred_count ?? 0} deferred
                &middot; {t.dropped_count ?? 0} dropped
              </span>
            </>
          ) : (
            <StatusBadge
              status={s.status === "running" ? "running" : "info"}
              text="no verdict yet"
            />
          )}
        </div>
      </div>
      {(t.must_fix ?? []).length > 0 && (
        <Sec title="must fix before ship" count={t.must_fix.length}>
          {t.must_fix.map(
            (m: { file?: string; summary?: string; raised_by?: string[] }, i: number) => (
              <div className="mf" key={JSON.stringify(m)}>
                <div className="mf-top">
                  <span className="mf-n">{i + 1}</span>
                  <code className="mf-file">{m.file}</code>
                  {(m.raised_by ?? []).map((l) => (
                    <LensChip key={l} name={l} />
                  ))}
                </div>
                <Expandable text={m.summary} limit={999} />
              </div>
            ),
          )}
        </Sec>
      )}
      {t.deferred_examples && (
        <Sec title="deferred, needs a human" count={t.deferred_count}>
          <ul className="defl">
            {t.deferred_examples.map((x: string) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </Sec>
      )}
      {t.rationale && (
        <Sec title="judge rationale">
          <div className="box">
            <Expandable text={t.rationale} limit={999} />
          </div>
        </Sec>
      )}
      <LensFindingsSection derived={d} s={s} />
    </>
  );
}

function VerifyBody({ t }: { t: StageDetail }) {
  return (
    <>
      {t.criteria_total != null && (
        <KvBlock
          pairs={[
            [
              "criteria",
              <span key="c">
                <b className="num">
                  {t.criteria_proven} / {t.criteria_total}
                </b>{" "}
                proven by driving the app
              </span>,
            ],
            [
              "doctor",
              t.doctor_ok == null ? (
                <GapBadge key="doctor" text="not recorded" />
              ) : (
                <StatusBadge
                  key="doctor"
                  status={t.doctor_ok ? "pass" : "fail"}
                  text={t.doctor_ok ? "ok" : "failed"}
                />
              ),
            ],
          ]}
        />
      )}
      {t.sample_verdicts && (
        <Sec title="per-criterion evidence" count={t.sample_verdicts.length}>
          <ul className="crit">
            {t.sample_verdicts.map((x: { criterion?: string; observed?: string }) => (
              <li key={x.criterion ?? JSON.stringify(x)}>
                <b>{x.criterion}</b>
                <p>{x.observed}</p>
              </li>
            ))}
          </ul>
        </Sec>
      )}
      {t.notes && (
        <Sec title="method">
          <div className="box">
            <Expandable text={t.notes} limit={999} />
          </div>
        </Sec>
      )}
    </>
  );
}

function PrBody({ t, derived: d }: { t: StageDetail; derived: DerivedRun }) {
  return (
    <>
      <KvBlock
        pairs={[
          [
            "url",
            t.url ? (
              <a key="url" href={t.url} target="_blank" rel="noopener">
                {t.url} ↗
              </a>
            ) : null,
          ],
          ["branch", t.branch ? <code key="b">{t.branch}</code> : null],
          ["base", t.base ? <code key="ba">{t.base}</code> : null],
          [
            "commit",
            t.commitSha ? (
              <code className="num" key="cs">
                {t.commitSha}
              </code>
            ) : null,
          ],
          [
            "files changed",
            t.filesChanged == null ? null : (
              <span className="num" key="fc">
                {t.filesChanged}
              </span>
            ),
          ],
          [
            "insertions",
            t.insertions == null ? null : (
              <span className="num" key="ins">
                +{t.insertions}
              </span>
            ),
          ],
        ]}
      />
      {d.run.prSummary && (
        <Sec title="pr body summary">
          <div className="box">
            <Expandable text={d.run.prSummary} limit={999} />
          </div>
        </Sec>
      )}
    </>
  );
}

function TrailingKvBlock({ t }: { t: StageDetail }) {
  if (t.net_lines_delta == null && t.tests_removed == null && t.gate_still_green == null) {
    return null;
  }
  return (
    <KvBlock
      pairs={[
        [
          "net lines",
          t.net_lines_delta == null ? null : (
            <span className="num" key="nl">
              {t.net_lines_delta}
            </span>
          ),
        ],
        [
          "tests removed",
          t.tests_removed == null ? null : (
            <span className="num" key="tr">
              {t.tests_removed}
            </span>
          ),
        ],
        [
          "gate after",
          t.gate_still_green ? (
            <StatusBadge key="gate-after" status="pass" text="still green" />
          ) : null,
        ],
      ]}
    />
  );
}

function RawDetail({ s }: { s: Stage }) {
  return (
    <details className="raw">
      <summary>raw stage detail &middot; {s.id}.json</summary>
      <pre>{JSON.stringify(s.detail, null, 2)}</pre>
    </details>
  );
}

function InspectorBody({ derived: d, stage: s }: { derived: DerivedRun; stage: Stage }) {
  const t: StageDetail = s.detail ?? {};
  return (
    <>
      <EvidenceGapBox t={t} />
      {s.type === "setup" && !t.evidenceGap && s.id === "collect" && <CollectBody t={t} />}
      {s.type === "setup" && s.id !== "collect" && <SetupBody t={t} />}
      {s.type === "plan" && !t.evidenceGap && s.id === "triage" && <TriageBody t={t} />}
      {s.type === "plan" && s.id !== "triage" && <PlanBody t={t} />}
      {s.type === "gate" && <GateBody t={t} s={s} />}
      {s.type === "judge" && <JudgeBody t={t} derived={d} s={s} />}
      {s.type === "verify" && <VerifyBody t={t} />}
      {s.type === "pr" && s.id === "publish" && !t.evidenceGap && <PublishBody t={t} />}
      {s.type === "pr" && s.id !== "publish" && <PrBody t={t} derived={d} />}
      {(s.type === "implement" ||
        s.type === "fix" ||
        s.type === "deslop" ||
        s.type === "deslop-tests") && <DiffViewer t={t} />}
      <TrailingKvBlock t={t} />
      <RawDetail s={s} />
    </>
  );
}

export function StageInspector({
  derived: d,
  stage: s,
  runId,
}: {
  derived: DerivedRun;
  stage: Stage;
  runId: string;
}) {
  const col = TAG_COLOR[s.type] ?? "var(--ink-2)";
  const ph = PHASES.find((p) => p.id === s.phase);
  return (
    <section className="pnl insp">
      <div className="insp-hd">
        <div className="row1">
          <span className="tag" style={{ color: col, borderColor: col }}>
            {TYPE_TAG[s.type] ?? ""} &middot; {TYPE_NAME[s.type] ?? s.type}
          </span>
          <StatusBadge status={s.status} />
          {s.detail?.evidenceGap && <GapBadge text="gap" />}
          <Link className="close" href={`/runs/${runId}`}>
            release ×
          </Link>
        </div>
        <h3>{s.label}</h3>
        <div className="insp-meta">
          <d>
            <span className="lbl">phase</span>
            <v style={{ color: ph ? ph.hue : "inherit" }}>
              {ph ? ph.label.toLowerCase() : s.phase}
            </v>
          </d>
          <d>
            <span className="lbl">stage id</span>
            <v>{s.id}</v>
          </d>
          <d>
            <span className="lbl">at</span>
            <v>
              {s.at ? fmtClock(s.at) : <span style={{ color: "var(--ink-3)" }}>not recorded</span>}
            </v>
          </d>
          {s.at && d.startMs != null && (
            <d>
              <span className="lbl">elapsed</span>
              <v>{shortDur(Date.parse(s.at) - d.startMs)}</v>
            </d>
          )}
          {s.attempt && (
            <d>
              <span className="lbl">attempt</span>
              <v>{s.attempt}</v>
            </d>
          )}
          {s.cycle != null && (
            <d>
              <span className="lbl">cycle</span>
              <v>{s.cycle}</v>
            </d>
          )}
        </div>
      </div>
      <div className="insp-bd">
        {s.summary && (
          <p className="txt" style={{ color: "var(--ink)", fontSize: 12 }}>
            {s.summary}
          </p>
        )}
        <InspectorBody derived={d} stage={s} />
      </div>
    </section>
  );
}

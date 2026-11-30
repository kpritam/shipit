"use client";

import { useMemo } from "react";
import type { MouseEvent, ReactNode } from "react";
import Link from "next/link";
import type { RegistryRunSummary, RegistryService } from "@/lib/derive";
import { fmtHumanDateTime, fmtRelative, durStr, fmtTokens } from "@/lib/derive";
import { SCORE_KEYS } from "@/lib/constants";
import { StatusBadge, WarnBadge } from "@/components/badges";
import { useMotion, useTransitionRouter } from "@/components/providers";
import { useVirtualList } from "@/lib/use-virtual-list";

/** Fixed row heights the virtualizer positions against - measured off the
 * real rendered `.reg-group-hd` / `.reg-row` (task text is 2-line clamped,
 * so real height is constant regardless of content length). Each slot is
 * taller than its visible content by `ROW_GAP`/`HDR_GAP`: the row/header
 * itself renders short of the slot, and the slot's own background (the
 * `.reg` container's `--line` colour showing through) fills the remainder -
 * a real visible gap between runs, not just a hairline border. */
const HDR_H = 34;
const ROW_H = 190;
const ROW_GAP = 8;

/** Direct port of the prototype's `renderRegistry()`/`registryRow()`/`fact()`/
 * `miniMeters()`. Used both on the fleet home (all services) and a single
 * repo's page (caller passes an array with exactly one `Service`) - same
 * component either way. */

function Fact({ label, value, dim }: { label: string; value: ReactNode; dim?: boolean }) {
  return (
    <d>
      <span className="lbl">{label}</span>
      <v className={dim ? "num dim" : "num"}>{value}</v>
    </d>
  );
}

function MiniMeters({ scores }: { scores: RegistryRunSummary["scores"] }) {
  if (!scores) {
    return (
      <>
        {SCORE_KEYS.map((sk, i) => (
          <div className="mtr" key={sk.k}>
            <span className="lbl">{sk.abbr}</span>
            <span className="bar">
              <span style={{ width: "0%", background: `var(--s${i + 1})` }} />
            </span>
            <span className="v num" title="no judge cycle yet">
              —
            </span>
          </div>
        ))}
      </>
    );
  }
  return (
    <>
      {SCORE_KEYS.map((sk, i) => {
        const v = scores[sk.k];
        return (
          <div className="mtr" key={sk.k}>
            <span className="lbl">{sk.abbr}</span>
            <span className="bar">
              <span
                style={{
                  width: `${((v ?? 0) * 100).toFixed(1)}%`,
                  background: `var(--s${i + 1})`,
                }}
              />
            </span>
            <span className="v num" title={v == null ? "not recorded" : undefined}>
              {v == null ? "—" : v.toFixed(2)}
            </span>
          </div>
        );
      })}
    </>
  );
}

const STATUS_LABEL: Record<RegistryRunSummary["status"], string> = {
  pr_opened: "pr opened",
  needs_review: "needs review",
  stopped_early: "stopped early",
  needs_input: "needs input",
  blocked: "blocked",
  pr_failed: "pr failed",
  budget_exhausted: "budget exhausted",
  crashed: "crashed",
  baseline_red: "baseline red",
  addressed: "addressed",
  nothing_to_do: "nothing to do",
  in_progress: "in progress",
};

/** Statuses where the run ended on a failure it could not recover from. */
const FAILED_STATUSES = new Set<RegistryRunSummary["status"]>([
  "blocked",
  "baseline_red",
  "crashed",
  "pr_failed",
]);

function RegistryRow({ r }: { r: RegistryRunSummary }) {
  const dur = durStr(r.durationMs);
  const tok = fmtTokens(r.tokensTotal);
  const chain = r.judgeChain.map((v) => ({ pass: "✓", fail: "✕", pending: "…" })[v]).join(" ");
  const clean = r.mustFix === 0 && r.status === "pr_opened";
  // The label previously read "pr opened" unconditionally regardless of
  // `r.status` - only the badge's color/glyph tracked the real status. A
  // blocked or needs-input run said it had shipped a PR it never opened,
  // which is exactly the false-confidence this app's own design principle
  // ("never celebrate a number it can't back") exists to prevent.
  const badgeStatus =
    r.status === "pr_opened"
      ? clean
        ? "pass"
        : "info"
      : FAILED_STATUSES.has(r.status)
        ? "fail"
        : "info";
  const { motion } = useMotion();
  const { transitionPush } = useTransitionRouter();
  const href = `/runs/${r.id}`;

  // Named view-transition targets morph this row's identity into the run
  // console's equivalent header cells on navigation - see Verdict, which
  // names the same three elements with the same `run.id` suffix. Plain
  // middle-click / ctrl-click / cmd-click still open a new tab normally,
  // since we only intercept the default left-click case.
  function onClick(e: MouseEvent<HTMLAnchorElement>) {
    if (!motion || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
      return;
    }
    e.preventDefault();
    transitionPush(href);
  }

  return (
    <Link href={href} className="reg-row" onClick={onClick}>
      <div className="reg-main">
        <div className="reg-top">
          <span className="reg-id num" style={{ viewTransitionName: `run-id-${r.id}` }}>
            {r.id}
          </span>
          <span style={{ viewTransitionName: `run-verdict-${r.id}` }}>
            <StatusBadge status={badgeStatus} text={STATUS_LABEL[r.status]} />
          </span>
          <span className="reg-pr" style={{ viewTransitionName: `run-pr-${r.id}` }}>
            PR #{r.prNumber ?? "—"}
          </span>
          <span className="lbl">{r.branch ?? "—"}</span>
          {r.verifyFail && <WarnBadge text="verify catch" />}
        </div>
        <p className="reg-task">{r.task}</p>
        <div className="reg-facts">
          <Fact
            label="started"
            value={
              r.startMs ? (
                <span title={fmtHumanDateTime(r.startedAt) ?? undefined}>
                  {fmtRelative(r.startedAt) ?? fmtHumanDateTime(r.startedAt)}
                </span>
              ) : (
                "not recorded"
              )
            }
            dim={!r.startMs}
          />
          <Fact label="duration" value={dur || "not recorded"} dim={!dur} />
          <Fact label="tokens" value={tok || "not recorded"} dim={!tok} />
          <Fact
            label="judge cycles"
            value={
              <>
                {r.judgeChain.length} <em>{chain}</em>
              </>
            }
          />
          <Fact label="must-fix left" value={String(r.mustFix)} />
          <Fact label="deferred" value={String(r.deferred)} />
          <Fact
            label="criteria"
            value={
              <>
                {r.criteriaProven} <em>/ {r.criteriaTotal}</em>
              </>
            }
          />
          <Fact label="findings" value={String(r.findingsTotal)} />
          <Fact
            label="stages"
            value={
              <>
                {r.stagesCount} <em>{r.gapStagesCount} gaps</em>
              </>
            }
          />
        </div>
      </div>
      <div className="reg-side">
        <MiniMeters scores={r.scores} />
        <span className="reg-go">open pipeline ›</span>
      </div>
    </Link>
  );
}

type FlatItem =
  | { kind: "header"; service: RegistryService }
  | { kind: "row"; run: RegistryRunSummary };

function flatten(services: RegistryService[]): FlatItem[] {
  const items: FlatItem[] = [];
  for (const sv of services) {
    items.push({ kind: "header", service: sv });
    sv.runs.forEach((d) => items.push({ kind: "row", run: d }));
  }
  return items;
}

/** Windowed rendering keeps this fast at the thousand-run scale the design
 * doc calls out - only the rows within `overscanPx` of the visible area ever
 * touch the DOM, regardless of how many runs a repo has accumulated. */
export function Registry({ services }: { services: RegistryService[] }) {
  const items = useMemo(() => flatten(services), [services]);
  const {
    containerRef,
    items: visible,
    total,
  } = useVirtualList({
    count: items.length,
    getHeight: (i) => (items[i]!.kind === "header" ? HDR_H : ROW_H),
  });

  return (
    <section className="pnl a-registry">
      <div className="pnl-hd">
        <h2>Run registry</h2>
        <div className="rd">
          <span className="lbl">
            {services.length} service{services.length === 1 ? "" : "s"}
          </span>
        </div>
      </div>
      <div className="reg" ref={containerRef}>
        {/* `.reg` is a column flexbox, so this sizing spacer is a flex item
            with a default flex-shrink of 1 - without pinning it, the flex
            algorithm crushes an explicit height down to the container's own
            size instead of letting `.reg`'s overflow:auto create real
            scroll, which silently defeats the whole virtualizer. */}
        <div style={{ position: "relative", height: total, width: "100%", flexShrink: 0 }}>
          {visible.map(({ index, top }) => {
            const it = items[index]!;
            if (it.kind === "header") {
              const sv = it.service;
              return (
                <div
                  className="reg-group-hd"
                  key={`h-${sv.repo}`}
                  style={{
                    position: "absolute",
                    top,
                    left: 0,
                    right: 0,
                    height: HDR_H,
                    overflow: "hidden",
                    borderBottom: "1px solid var(--line-hi)",
                    borderTop: index === 0 ? "none" : undefined,
                  }}
                >
                  <b>{sv.label}</b>
                  <span className="lbl">
                    {sv.runs.length} run{sv.runs.length === 1 ? "" : "s"} · latest first
                  </span>
                </div>
              );
            }
            return (
              <div
                key={`r-${it.run.id}`}
                style={{ position: "absolute", top, left: 0, right: 0, height: ROW_H }}
              >
                {/* Shorter than the slot on purpose - the slot's leftover
                    `ROW_GAP` px shows `.reg`'s own background through as a
                    real visible gap between runs, per user feedback that
                    consecutive runs read as one crowded block. */}
                <div style={{ height: ROW_H - ROW_GAP, overflow: "hidden" }}>
                  <RegistryRow r={it.run} />
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

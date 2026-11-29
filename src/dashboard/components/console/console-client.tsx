"use client";

import { useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { DerivedRun } from "@/lib/derive";
import { PipelineGraphPanel } from "@/components/canvas/pipeline-graph";
import { usePageNav } from "@/components/providers";
import { GraphPeekProvider } from "./graph-peek";
import { Ledger } from "./ledger";
import { ScoresPanel } from "./scores-panel";
import { StageInspector } from "./stage-inspector";
import { Timeline } from "./timeline";
import { Verdict } from "./verdict";

/** Owns the `?stage=` query param that replaces the prototype's in-memory
 * `state.level`/`state.stageId` - Escape clears it, clicking a graph node /
 * timeline event / ledger "focus" button sets it via real navigation
 * (`<Link>`/`router.push`), and the docked Stage Inspector renders whenever
 * it's present. Everything else (`.console[data-focus]`, `.a-right[data-focus]`,
 * ledger dimming) is a direct function of whether `stageId` is set. */
export function ConsoleClient({ derived }: { derived: DerivedRun }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const stageId = searchParams.get("stage");
  const focused = stageId ? (derived.stages.find((s) => s.id === stageId) ?? null) : null;
  const runId = derived.run.id;

  usePageNav(
    [
      { label: "run registry", href: "/" },
      { label: `${runId} · PR #${derived.run.prNumber ?? "—"}`, href: `/runs/${runId}` },
      ...(focused ? [{ label: focused.label }] : []),
    ],
    derived.run.repo,
    true,
  );

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && stageId) {
        router.push(`/runs/${runId}`);
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [stageId, runId, router]);

  function onPick(id: string | null) {
    router.push(id ? `/runs/${runId}?stage=${id}` : `/runs/${runId}`);
  }

  return (
    <div className="view">
      <GraphPeekProvider>
        <div className="console" data-focus={focused ? "1" : "0"}>
          <Verdict derived={derived} />
          <ScoresPanel derived={derived} />
          <PipelineGraphPanel derived={derived} focusId={stageId} onPick={onPick} />
          <div className="a-right" data-focus={focused ? "1" : "0"}>
            {focused && <StageInspector derived={derived} stage={focused} runId={runId} />}
            <Timeline derived={derived} runId={runId} focusId={stageId} />
          </div>
          <Ledger derived={derived} runId={runId} focusId={stageId} />
        </div>
      </GraphPeekProvider>
    </div>
  );
}

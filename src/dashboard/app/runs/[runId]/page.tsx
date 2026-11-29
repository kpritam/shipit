import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ConsoleClient } from "@/components/console/console-client";
import { getRun } from "@/lib/runs";

/** One run's console: verdict, scores, pipeline graph, timeline and ledger.
 * `getRun` only matches run directories it has listed itself, so an arbitrary
 * `runId` can never resolve to a path outside `SHIPIT_ROOT`. `ConsoleClient`
 * owns the `?stage=` query param and registers its own breadcrumbs; it reads
 * `useSearchParams`, which needs a Suspense boundary. */
export default async function RunPage({ params }: { params: Promise<{ runId: string }> }) {
  const { runId } = await params;
  const derived = await getRun(runId);
  if (!derived) {
    notFound();
  }
  return (
    <Suspense>
      <ConsoleClient derived={derived} />
    </Suspense>
  );
}

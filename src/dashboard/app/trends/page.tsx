import { buildServices, isFollowupRun } from "@/lib/derive";
import { listRuns } from "@/lib/runs";
import { PageNav } from "@/components/page-nav";
import { Delta } from "@/components/panels/delta";
import { FindingsPanel } from "@/components/panels/findings-panel";
import { IntegrityPanel } from "@/components/panels/integrity-panel";
import { LoopMapPanel } from "@/components/panels/loop-map-panel";
import { PhasesPanel } from "@/components/panels/phases-panel";
import { TokensPanel } from "@/components/panels/tokens-panel";

/** The prototype's five service-scoped Overview Wall panels (Delta, Findings,
 * Loop map, Integrity, Phases), reachable here with a repo selector instead
 * of the prototype's service-tile click - "all repos" (no `?repo=`) simply
 * feeds every panel the full fleet instead of one repo's runs; the panel
 * logic itself is already scope-agnostic. */
export default async function TrendsPage({
  searchParams,
}: {
  searchParams: Promise<{ repo?: string }>;
}) {
  const [{ repo }, allRuns] = await Promise.all([searchParams, listRuns()]);
  const services = buildServices(allRuns);
  const inScope = repo ? allRuns.filter((d) => d.run.repo === repo) : allRuns;
  const scopedRuns = inScope.filter((d) => !isFollowupRun(d.run));
  const followups = inScope.length - scopedRuns.length;
  const label = repo ? (services.find((s) => s.repo === repo)?.label ?? repo) : "All repos";

  return (
    <div className="scroll-page">
      <PageNav
        crumbs={[{ label: "run registry", href: "/" }, { label: "Trends" }]}
        railRepo={label}
      />
      <div className="page-hd">
        <h1>Trends — {label}</h1>
        <form className="filter-row" style={{ padding: 0, marginTop: 8 }}>
          <label className="lbl" htmlFor="repo-select">
            scope
          </label>
          <select id="repo-select" name="repo" defaultValue={repo ?? ""}>
            <option value="">all repos</option>
            {services.map((s) => (
              <option key={s.repo} value={s.repo}>
                {s.label}
              </option>
            ))}
          </select>
          <button type="submit" className="toggle">
            apply
          </button>
        </form>
      </div>
      <div className="page-bd">
        {followups > 0 && (
          <p className="pnl-note">
            {`${followups} follow-up run${followups === 1 ? " is" : "s are"} not compared here: a follow-up addresses PR comments and records no scores or findings. The run registry lists every run.`}
          </p>
        )}
        <Delta runs={scopedRuns} />
        <FindingsPanel runs={scopedRuns} />
        <LoopMapPanel runs={scopedRuns} />
        <IntegrityPanel runs={scopedRuns} />
        <PhasesPanel runs={scopedRuns} />
        <TokensPanel runs={scopedRuns} />
      </div>
    </div>
  );
}

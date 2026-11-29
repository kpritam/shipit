import { listRuns } from "@/lib/runs";
import { buildServices, toRegistryServices } from "@/lib/derive";
import { PageNav } from "@/components/page-nav";
import { Registry } from "@/components/panels/registry";
import { ServicesRow } from "@/components/panels/services-row";
import { Ticker } from "@/components/panels/ticker";

/** Reading `$SHIPIT_ROOT` off disk gives Next no signal that this page's
 * output can change between requests - with no dynamic route param and no
 * cookies/headers/searchParams, it would otherwise be prerendered once at
 * `next build` time and served as a static, never-refreshing snapshot in
 * production (confirmed: `next build`'s route table marked "/" static before
 * this). The filesystem is supposed to be the live source of truth here, so
 * this route must never be static. */
export const dynamic = "force-dynamic";

/** Fleet home. Ported from the prototype's Level 0 (Overview Wall), minus
 * the five service-scoped panels - those live at "/trends" now, per the
 * design doc's route split. `npm run dev` against an empty `$SHIPIT_ROOT`
 * must show a real empty state, which the prototype (built against a
 * two-run fixture) never needed to handle. */
export default async function FleetHomePage() {
  const runs = await listRuns();
  const services = buildServices(runs);

  return (
    <div className="app-shell">
      <PageNav crumbs={[{ label: "run registry" }]} />
      <main className="view">
        {services.length === 0 ? (
          <div className="page-hd">
            <h1>No runs yet</h1>
            <p>
              Nothing found under <code>$SHIPIT_ROOT/runs</code>. Once the Shipit pipeline finishes
              its first run, it will show up here.
            </p>
          </div>
        ) : (
          <div className="wall fleet-home">
            <ServicesRow services={services} />
            <Ticker runs={runs} />
            <Registry services={toRegistryServices(services)} />
          </div>
        )}
      </main>
    </div>
  );
}

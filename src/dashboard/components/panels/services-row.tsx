import Link from "next/link";
import type { Service } from "@/lib/derive";

/** Direct port of the prototype's `svcTile()`/`renderServices()`, minus the
 * in-place "selected service" concept (`data-svc`/`aria-pressed`) - each tile
 * now navigates to its own repo page instead. */

function ServiceTile({ sv }: { sv: Service }) {
  return (
    <Link
      href={`/repos/${sv.repo.split("/").map(encodeURIComponent).join("/")}`}
      className="svc-tile"
    >
      <div className="svc-top">
        <b>{sv.label}</b>
      </div>
      <div className="svc-stats">
        <d>
          <span className="lbl">runs</span>
          <v>{sv.runs.length}</v>
        </d>
        <d>
          <span className="lbl">shipped</span>
          <v>
            {sv.shipped}/{sv.runs.length}
          </v>
        </d>
        <d>
          <span className="lbl">first-try clean</span>
          <v>
            {sv.cleanCount}/{sv.runs.length}
          </v>
        </d>
        <d>
          <span className="lbl">latest</span>
          <v>PR #{sv.latest.run.prNumber ?? "—"}</v>
        </d>
      </div>
      <div
        className="svc-strip"
        role="img"
        aria-label={`${sv.cleanCount} of ${sv.runs.length} runs in this service shipped with zero fix cycles`}
      >
        {sv.runs.map((d) => {
          const clean = d.judges.every((j) => (j.detail.must_fix || []).length === 0);
          return (
            <i
              key={d.run.id}
              data-clean={clean ? 1 : 0}
              title={`PR #${d.run.prNumber ?? "—"}${
                clean
                  ? " shipped clean on the first cycle"
                  : " needed at least one fix cycle before it shipped"
              }`}
            />
          );
        })}
      </div>
    </Link>
  );
}

export function ServicesRow({ services }: { services: Service[] }) {
  const totalRuns = services.reduce((a, sv) => a + sv.runs.length, 0);
  return (
    <section className="pnl a-services">
      <div className="pnl-hd">
        <h2>Services</h2>
        <div className="rd">
          <span className="lbl">
            {services.length} service{services.length === 1 ? "" : "s"} · {totalRuns} runs total
          </span>
        </div>
      </div>
      <div className="svc-row">
        {services.map((sv) => (
          <ServiceTile key={sv.repo} sv={sv} />
        ))}
      </div>
    </section>
  );
}

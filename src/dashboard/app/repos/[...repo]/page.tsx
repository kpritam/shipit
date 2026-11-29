import Link from "next/link";
import { notFound } from "next/navigation";
import { buildServices, toRegistryServices } from "@/lib/derive";
import { listRuns } from "@/lib/runs";
import { PageNav } from "@/components/page-nav";
import { Registry } from "@/components/panels/registry";

/** That repo's own run list, pre-filtered - same `<Registry>` component the
 * fleet home uses, per the design doc's "same table component, pre-filtered"
 * bullet - plus a link into "/trends" scoped to this repo.
 *
 * Catch-all segment (`[...repo]`, not `[repo]`): repo identity can be
 * `org/repo` (parsed from a PR URL, per `deriveRepoIdentity`), and a
 * percent-encoded slash inside a single dynamic segment does not round-trip
 * through Next's router - `/repos/acme%2Fsome-repo` 404s. A real path
 * (`/repos/acme/some-repo`) parsed back into `["acme", "some-repo"]` does. */
export default async function RepoPage({ params }: { params: Promise<{ repo: string[] }> }) {
  const { repo: repoSegments } = await params;
  // Next.js already URL-decodes each catch-all segment.
  const repo = repoSegments.join("/");
  const runs = await listRuns();
  const services = buildServices(runs).filter((s) => s.repo === repo);
  if (!services.length) {
    notFound();
  }
  const service = services[0]!;

  return (
    <div className="scroll-page">
      <PageNav
        crumbs={[{ label: "run registry", href: "/" }, { label: service.label }]}
        railRepo={service.label}
      />
      <div className="page-hd">
        <h1>{service.label}</h1>
        <p>
          {service.runs.length} run{service.runs.length === 1 ? "" : "s"} &middot; {service.shipped}{" "}
          shipped &middot; {service.cleanCount} first-try clean &middot;{" "}
          <Link href={`/trends?repo=${encodeURIComponent(repo)}`}>learn from past runs →</Link>
        </p>
      </div>
      <div className="page-bd">
        <Registry services={toRegistryServices(services)} />
      </div>
    </div>
  );
}

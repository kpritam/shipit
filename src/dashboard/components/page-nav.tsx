"use client";

import { usePageNav } from "./providers";
import type { Crumb } from "./providers";

/** Drop this into any server-component page to register its breadcrumb +
 * "repo" readout in the shared header, without turning the whole page into a
 * client component - the nav context lives above every route in
 * `app/layout.tsx` and outlives client-side navigation between pages, so
 * every page must (re)assert its own crumbs on mount rather than relying on
 * whatever the previous page left behind. */
export function PageNav({
  crumbs,
  railRepo = "",
  hintVisible = false,
}: {
  crumbs: Crumb[];
  railRepo?: string;
  hintVisible?: boolean;
}) {
  usePageNav(crumbs, railRepo, hintVisible);
  return null;
}

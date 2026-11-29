"use client";

import Link from "next/link";
import { FpsMeter } from "./canvas/fps-meter";
import { useMotion, useNav } from "./providers";

/** The header rail, ported from the prototype's `.rail` verbatim - brand +
 * beacon, live breadcrumbs (page-registered via `usePageNav`), the current
 * repo readout, the fps instrument, and the motion toggle. */
export function Header() {
  const { motion, toggle } = useMotion();
  const { crumbs, railRepo, hintVisible } = useNav();

  return (
    <header className="rail">
      <div className="rail-cell">
        <span className="beacon" aria-hidden="true" />
        <span className="brand">PIPELINE CONTROL</span>
      </div>
      <div className="rail-cell grow">
        <nav className="crumbs" aria-label="drill-down position">
          {crumbs.map((c, i) => (
            <span
              key={c.href ?? c.label}
              style={{ display: "inline-flex", alignItems: "center", gap: 7 }}
            >
              {i > 0 && <span className="sep">/</span>}
              {c.href ? (
                <Link href={c.href}>{c.label}</Link>
              ) : (
                <span className="now">{c.label}</span>
              )}
            </span>
          ))}
        </nav>
        <span className="rail-hint" hidden={!hintVisible}>
          click a node to focus · esc releases
        </span>
      </div>
      <div className="rail-cell">
        <span className="lbl">repo</span>
        <span>{railRepo}</span>
      </div>
      <div className="rail-cell">
        <FpsMeter />
      </div>
      <div className="rail-cell end">
        <button className="toggle" aria-pressed={motion} onClick={toggle}>
          <i aria-hidden="true" />
          <span>{motion ? "motion on" : "motion off"}</span>
        </button>
      </div>
    </header>
  );
}

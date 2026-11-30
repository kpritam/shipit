import { SEV_GLYPH } from "@/lib/constants";

/** Three distinct silhouettes so status never rides on color alone - direct
 * ports of the prototype's `statusBadge()`/`sevBadge()`/`gapBadge()`/`lensChip()`. */

const STATUS_MAP = {
  pass: { cls: "pass", glyph: "✓", def: "pass" },
  fail: { cls: "fail", glyph: "✕", def: "fail" },
  info: { cls: "info", glyph: "•", def: "info" },
  // Reuses the warn hue (DESIGN.md's "now" breadcrumb role) rather than a
  // new hue - running is transient attention, not a fourth status meaning.
  running: { cls: "warn", glyph: "…", def: "running" },
} as const;

export function StatusBadge({
  status,
  text,
}: {
  status: "pass" | "fail" | "info" | "running";
  text?: string;
}) {
  const m = STATUS_MAP[status];
  return (
    <span className={`bdg ${m.cls}`}>
      <i aria-hidden="true">{m.glyph}</i>
      {text ?? m.def}
    </span>
  );
}

export function WarnBadge({ glyph = "!", text }: { glyph?: string; text: string }) {
  return (
    <span className="bdg warn">
      <i aria-hidden="true">{glyph}</i>
      {text}
    </span>
  );
}

export function SampleBadge({ text = "illustrative" }: { text?: string }) {
  return (
    <span className="bdg smpl">
      <i aria-hidden="true">◇</i>
      {text}
    </span>
  );
}

export function SevBadge({ sev, n }: { sev: string; n?: number }) {
  const s = (sev || "unknown").toLowerCase();
  return (
    <span className="sev" data-s={s}>
      <i aria-hidden="true">{SEV_GLYPH[s] ?? "?"}</i>
      {s}
      {n != null && <span className="num"> {n}</span>}
    </span>
  );
}

export function GapBadge({ text = "evidence gap" }: { text?: string }) {
  return (
    <span className="gapt" title="the run's own archive.json recorded this artifact as missing">
      <i aria-hidden="true">▨</i>
      {text}
    </span>
  );
}

export function LensChip({ name }: { name: string }) {
  return <span className="lens">{name}</span>;
}

/** Inline "this value was never recorded" - for a cell or readout that would
 * otherwise print a number. Never use a zero or a dash in its place. */
export function NotRecorded({ text = "not recorded" }: { text?: string }) {
  return <span className="nr">{text}</span>;
}

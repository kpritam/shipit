/**
 * Direct port of the prototype's `legendHtml()` for the pipeline graph panel
 * - JSX SVGs instead of a hand-templated HTML string, since this legend is
 * static markup with no per-instance data to inject. No "use client": this
 * has no hooks/state, so it renders fine wherever it's imported.
 */
export function GraphLegend() {
  return (
    <div className="legend">
      <div className="lg">
        <span style={{ color: "var(--ink-2)", letterSpacing: ".16em", fontWeight: 700 }}>
          PIPELINE GRAPH
        </span>
      </div>
      <LegendItem label="implement">
        <svg width="26" height="14" viewBox="0 0 26 14" aria-hidden="true">
          <rect
            x="1"
            y="1"
            width="24"
            height="12"
            rx="3"
            fill="none"
            stroke="var(--ph-implement)"
            strokeWidth="1.4"
          />
        </svg>
      </LegendItem>
      <LegendItem label="judge">
        <svg width="26" height="14" viewBox="0 0 26 14" aria-hidden="true">
          <path
            d="M6 1 H20 L25 7 L20 13 H6 L1 7 Z"
            fill="none"
            stroke="var(--judge)"
            strokeWidth="1.4"
          />
        </svg>
      </LegendItem>
      <LegendItem label="fix">
        <svg width="26" height="14" viewBox="0 0 26 14" aria-hidden="true">
          <path
            d="M5 1 H21 L25 4 V10 L21 13 H5 L1 10 V4 Z"
            fill="none"
            stroke="var(--fix)"
            strokeWidth="1.4"
          />
        </svg>
      </LegendItem>
      <LegendItem label="verify">
        <svg width="26" height="14" viewBox="0 0 26 14" aria-hidden="true">
          <rect
            x="1"
            y="1"
            width="24"
            height="12"
            fill="none"
            stroke="var(--warn)"
            strokeWidth="1.4"
          />
          <rect
            x="4"
            y="4"
            width="18"
            height="6"
            fill="none"
            stroke="var(--warn)"
            strokeWidth="0.8"
            opacity={0.5}
          />
        </svg>
      </LegendItem>
      <LegendItem label="gate on its stage">
        <svg width="26" height="14" viewBox="0 0 26 14" aria-hidden="true">
          <path d="M13 2 L20 7 L13 12 L6 7 Z" fill="none" stroke="var(--pass)" strokeWidth="1.4" />
        </svg>
      </LegendItem>
      <LegendItem label="▨ evidence gap">
        <svg width="26" height="14" viewBox="0 0 26 14" aria-hidden="true">
          <rect
            x="1"
            y="1"
            width="24"
            height="12"
            rx="3"
            fill="none"
            stroke="var(--gap)"
            strokeWidth="1.4"
            strokeDasharray="3 2"
          />
        </svg>
      </LegendItem>
      <LegendItem label="fail path">
        <svg width="26" height="14" viewBox="0 0 26 14" aria-hidden="true">
          <path d="M1 7 H24" stroke="var(--fail)" strokeWidth="1.4" strokeDasharray="4 3" />
          <path d="M24 7 l-5 -3 v6 z" fill="var(--fail)" />
        </svg>
      </LegendItem>
      <LegendItem label="↻ re-review">
        <svg width="26" height="14" viewBox="0 0 26 14" aria-hidden="true">
          <path
            d="M24 3 H8 a6 6 0 0 0 0 8 H24"
            fill="none"
            stroke="var(--judge)"
            strokeWidth="1.4"
            strokeDasharray="4 3"
          />
        </svg>
      </LegendItem>
    </div>
  );
}

function LegendItem({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="lg">
      {children}
      <span>{label}</span>
    </div>
  );
}

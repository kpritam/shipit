import { PHASES, TYPE_NAME, TYPE_TAG } from "@/lib/constants";
import { clamp, fmtClock, narrowLabel, judgeVerdict } from "@/lib/derive";
import type { DerivedRun } from "@/lib/derive";
import type { Phase, Stage, StageStatus } from "@/lib/schema";
import { readTokens, rgba } from "./canvas-colors";
import type { ColorTokens } from "./canvas-colors";

// ---------------------------------------------------------------------------
// pending-stage ghosts
// ---------------------------------------------------------------------------

/** One placeholder for a `DerivedRun.run.pending` entry - the fixed
 * skeleton's next stage type(s) that haven't started at all yet (see
 * `computePending` in `lib/parse-run.ts`). Deliberately a narrower shape than
 * `GraphNode`: a ghost has no `Stage` to point at, no status, no timeline
 * position, and is never hit-tested, so it carries only what its own render
 * pass in `draw()` needs. Kept out of `this.nodes`/`this.byStage` entirely -
 * that is what keeps it invisible to `_pick()`, edge-building, and
 * `computeRelated()` without any extra filtering logic in those places. */
export interface GhostNode {
  id: string;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
  lx: number;
  rx: number;
  ty: number;
  by: number;
}

/**
 * Direct TS port of the control-room prototype's pipeline visualizer
 * (an earlier prototype, not included in this repo): the
 * bezier/geometry helpers, the `shortOf`/`microOf` node-label generators, and
 * the `PipelineGraph` class itself. Method names and internal logic are kept
 * verbatim, with behavioral changes: the prototype's global mutable `motion`
 * boolean becomes a public field on the instance (`graph.motion = ...`) that
 * the React wrapper keeps in sync with `useMotion()`, since this plain class
 * has no access to React context; and the click-to-focus camera zoom is
 * capped much closer to 1x (see `computeCameraTarget`) - every node already
 * fits on screen at scale 1, so the original 1.7x zoom-and-recenter read as
 * the whole viewport lurching rather than a deliberate nudge toward what was
 * clicked.
 */

// ---------------------------------------------------------------------------
// geometry helpers
// ---------------------------------------------------------------------------

function bez(
  p0: [number, number],
  p1: [number, number],
  p2: [number, number],
  p3: [number, number],
  n: number,
): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const u = i / n,
      v = 1 - u;
    out.push([
      v * v * v * p0[0] + 3 * v * v * u * p1[0] + 3 * v * u * u * p2[0] + u * u * u * p3[0],
      v * v * v * p0[1] + 3 * v * v * u * p1[1] + 3 * v * u * u * p2[1] + u * u * u * p3[1],
    ]);
  }
  return out;
}

function polyLen(pts: [number, number][]): { L: number; acc: number[] } {
  let L = 0;
  const acc = [0];
  for (let i = 1; i < pts.length; i++) {
    const prev = pts[i - 1]!,
      cur = pts[i]!;
    L += Math.hypot(cur[0] - prev[0], cur[1] - prev[1]);
    acc.push(L);
  }
  return { L, acc };
}

function ptAt(e: GraphEdge, u: number): [number, number] {
  const target = u * e.len.L,
    acc = e.len.acc,
    pts = e.pts;
  for (let i = 1; i < acc.length; i++) {
    const ai = acc[i]!;
    if (ai >= target) {
      const aPrev = acc[i - 1]!;
      const seg = ai - aPrev || 1,
        f = (target - aPrev) / seg;
      const p0 = pts[i - 1]!,
        p1 = pts[i]!;
      return [p0[0] + (p1[0] - p0[0]) * f, p0[1] + (p1[1] - p0[1]) * f];
    }
  }
  return pts.at(-1)!;
}

function fit(
  ctx: CanvasRenderingContext2D,
  txt: string | number | null | undefined,
  max: number,
): string {
  const str = String(txt == null ? "" : txt);
  if (ctx.measureText(str).width <= max) {
    return str;
  }
  let s = str;
  while (s.length > 1 && ctx.measureText(s + "…").width > max) {
    s = s.slice(0, -1);
  }
  return s + "…";
}

/** True for a parallel sibling whose full label does not fit beside its chip. */
function isNarrow(ctx: CanvasRenderingContext2D, n: GraphNode): boolean {
  if (!n.groupSize) {
    return false;
  }
  ctx.font = "600 10.5px ui-monospace, Menlo, monospace";
  return ctx.measureText(n.short).width > n.w - 44;
}

// ---------------------------------------------------------------------------
// node label generators
// ---------------------------------------------------------------------------

export function shortOf(s: Stage): string {
  const L = s.label || "";
  switch (s.type) {
    case "setup": {
      return "baseline";
    }
    case "locate": {
      const m = L.split("—")[1] || L;
      return m.trim() || "locate";
    }
    case "plan": {
      return s.detail?.tasks ? s.detail.tasks.length + " tasks" : "plan";
    }
    case "implement": {
      const m = L.split("—")[1] || L;
      return m.split(":")[0]!.trim() || "implement";
    }
    case "gate": {
      return "gate";
    }
    case "deslop": {
      return "prose slop";
    }
    case "deslop-tests": {
      return "test slop";
    }
    case "review": {
      const m = L.split("—")[1] || L;
      return m.trim() || "review";
    }
    case "judge": {
      return "cycle " + s.cycle;
    }
    case "fix": {
      if (s.phase === "verify") {
        return "vrf catch";
      }
      // /shipit-followup's address stage has an attempt, not a review cycle.
      return s.cycle == null && s.attempt
        ? "attempt " + s.attempt.replace(/^a/, "")
        : "cycle " + (s.cycle ?? 0);
    }
    case "verify": {
      // `s.attempt` (e.g. "a1") is a declared field, not decoded from `s.id` -
      // the previous `s.id.slice(-1)` broke past attempt 9.
      return s.label.includes("attempt")
        ? "attempt " + (s.attempt ?? "").replace(/^a/, "")
        : "criteria";
    }
    case "pr": {
      return "opened";
    }
    default: {
      return s.type;
    }
  }
}

export function microOf(s: Stage, d: DerivedRun): string {
  const t = s.detail ?? {};
  switch (s.type) {
    case "setup": {
      return "size " + (t.size || "?");
    }
    case "locate": {
      return t.evidenceGap ? "no artifact" : (t.files || []).length + " files";
    }
    case "plan": {
      return "scoped";
    }
    case "implement": {
      return t.evidenceGap ? "no artifact" : (t.changed_files || t.files || []).length + " files";
    }
    case "gate": {
      return d.run.gateCommand;
    }
    case "deslop": {
      return t.net_lines_delta == null ? "cleaned" : t.net_lines_delta + " lines";
    }
    case "deslop-tests": {
      return (t.tests_removed || 0) + " tests cut";
    }
    case "review": {
      return t.evidenceGap ? "no artifact" : (t.findings || []).length + " findings";
    }
    case "judge": {
      if (!judgeVerdict(s)) {
        return "no verdict yet";
      }
      return t.pass
        ? (t.deferred_count || 0) + " deferred"
        : (t.must_fix || []).length + " must-fix";
    }
    case "fix": {
      return (t.resolutions || []).length + " resolved";
    }
    case "verify": {
      return t.criteria_proven == null
        ? t.evidenceGap
          ? "no artifact"
          : "gate driven"
        : t.criteria_proven + "/" + t.criteria_total + " proven";
    }
    case "pr": {
      return "#" + (d.run.prNumber ?? "?");
    }
    default: {
      return "";
    }
  }
}

// ---------------------------------------------------------------------------
// tooltip markup - imperative innerHTML, matching the class's own `_mm()`
// ---------------------------------------------------------------------------

const ESC: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
function esc(v: unknown): string {
  return String(v == null ? "" : v).replaceAll(/[&<>"']/g, (c) => ESC[c] ?? c);
}

function statusBadgeHtml(status: StageStatus): string {
  const map: Record<StageStatus, [string, string, string]> = {
    pass: ["pass", "✓", "pass"],
    fail: ["fail", "✕", "fail"],
    info: ["info", "•", "info"],
    running: ["warn", "…", "running"],
  };
  const [cls, gl, tx] = map[status];
  return '<span class="bdg ' + cls + '"><i aria-hidden="true">' + gl + "</i>" + esc(tx) + "</span>";
}

function gapBadgeHtml(text: string): string {
  return (
    '<span class="gapt" title="the run’s own archive.json recorded this artifact as missing">' +
    '<i aria-hidden="true">▨</i>' +
    esc(text) +
    "</span>"
  );
}

// ---------------------------------------------------------------------------
// node / edge shapes
// ---------------------------------------------------------------------------

export interface GraphNode {
  id: string;
  s: Stage;
  type: Stage["type"];
  phase: Phase;
  pi: number;
  x: number;
  y: number;
  w: number;
  h: number;
  lx: number;
  rx: number;
  ty: number;
  by: number;
  revIdx: number;
  short: string;
  micro: string;
  gap: boolean;
  status: StageStatus;
  isGate?: boolean;
  of?: GraphNode;
  gate?: GraphNode;
  /** Set only on nodes that are part of a real `groupId` sibling group (size
   * > 1) laid out side-by-side - see `layout()`. `groupSpan` (the pixel
   * extent of the whole row) is set only on the leftmost sibling, which is
   * the one `draw()` uses to paint the shared "N in parallel" cue once per
   * group rather than once per sibling. */
  groupSize?: number;
  groupSpan?: { lx: number; rx: number };
}

export interface GraphEdge {
  a: GraphNode;
  b: GraphNode;
  pts: [number, number][];
  len: { L: number; acc: number[] };
  kind: "loop" | "hot" | "down" | "cross" | "stub";
  parts: number;
}

// ---------------------------------------------------------------------------
// the class
// ---------------------------------------------------------------------------

export class PipelineGraph {
  /** Replaces the prototype's global mutable `motion` - the React wrapper
   * keeps this in sync with `useMotion()` and calls `tick()` when it flips. */
  motion = true;

  cv: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  tip: HTMLDivElement;
  nodes: GraphNode[] = [];
  edges: GraphEdge[] = [];
  /** Placeholders for `d.run.pending` - see `GhostNode`. Populated in
   * `layout()`, rendered in `draw()`; deliberately not merged into `nodes`. */
  ghosts: GhostNode[] = [];
  hover: string | null = null;
  focus: string | null = null;
  /** Non-committal highlight driven by hovering a ledger card - reuses the
   * hover visual treatment in draw() without moving the camera, so scrubbing
   * the ledger never causes a viewport jump. Distinct from the committed
   * `focus` a click sets, which does nudge the camera (see
   * `computeCameraTarget`). */
  peek: string | null = null;
  related?: Set<string>;
  t0: number;
  raf = 0;
  dpr = 1;
  /** Current and target camera state. `setFocus` sets the target (fit the
   * focused node + its related set into view, capped to a subtle zoom so a
   * lone node doesn't dominate the panel; identity view when focus clears).
   * draw() eases the current values toward it every frame. */
  camX = 0;
  camY = 0;
  camScale = 1;
  camTX = 0;
  camTY = 0;
  camTScale = 1;
  onPick: ((id: string | null) => void) | null = null;
  d?: DerivedRun;
  byStage = new Map<string, GraphNode>();
  W = 0;
  H = 0;
  nodeW = 0;
  nodeH = 0;
  /** Crowded layout: single-line nodes, no second (micro) line. */
  compact = false;
  padT = 0;
  padB = 0;
  padL = 0;
  colW = 0;
  revealDur = 0;
  C: ColorTokens;
  ro: ResizeObserver;

  constructor(canvas: HTMLCanvasElement, tip: HTMLDivElement) {
    this.cv = canvas;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("PipelineGraph: 2d context unavailable");
    }
    this.ctx = ctx;
    this.tip = tip;
    this.t0 = performance.now();
    this.C = readTokens();
    this._mm = this._mm.bind(this);
    this._ml = this._ml.bind(this);
    this._cl = this._cl.bind(this);
    canvas.addEventListener("mousemove", this._mm);
    canvas.addEventListener("mouseleave", this._ml);
    canvas.addEventListener("click", this._cl);
    this.ro = new ResizeObserver(() => this.resize());
    if (canvas.parentElement) {
      this.ro.observe(canvas.parentElement);
    }
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.cv.removeEventListener("mousemove", this._mm);
    this.cv.removeEventListener("mouseleave", this._ml);
    this.cv.removeEventListener("click", this._cl);
  }

  setRun(d: DerivedRun) {
    // A `?stage=` navigation re-fetches the same run from the server and
    // hands back a structurally-identical but referentially-new `derived`,
    // which re-triggers this call. Only a genuine run switch should replay
    // the reveal/stagger animation or snap the camera - otherwise every
    // focus click replayed the reveal (the graph appeared to vanish and
    // refade in) and reset the zoom to identity out from under the ease
    // that `setFocus` was mid-way through.
    const isNewRun = this.d?.run.id !== d.run.id;
    this.d = d;
    if (isNewRun) {
      this.t0 = performance.now();
      this.camX = 0;
      this.camTX = 0;
      this.camY = 0;
      this.camTY = 0;
      this.camScale = 1;
      this.camTScale = 1;
    }
    this.resize();
  }

  setFocus(id: string | null) {
    this.focus = id;
    this.computeRelated();
    this.computeCameraTarget();
    this.tick();
  }

  setPeek(id: string | null) {
    if (this.peek === id) {
      return;
    }
    this.peek = id;
    this.tick();
  }

  computeRelated() {
    const set = new Set<string>();
    if (this.focus) {
      set.add(this.focus);
      const n = this.nodes.find((x) => x.id === this.focus);
      if (n && n.gate) {
        set.add(n.gate.id);
      }
      if (n && n.type === "gate" && n.s.target) {
        set.add(n.s.target);
      }
      this.edges.forEach((e) => {
        if (e.a.id === this.focus) {
          set.add(e.b.id);
        }
        if (e.b.id === this.focus) {
          set.add(e.a.id);
        }
      });
    }
    this.related = set;
  }

  /** A light emphasis nudge, capped at 1.1x, anchored at the focused node's
   * own position rather than recentering it to the canvas middle - the graph
   * already lays out every node within the panel at scale 1, so this isn't
   * a scroll-into-view. Anchoring at the node itself (instead of panning its
   * bounding box to center-screen) keeps the shift everywhere else
   * proportional to how little zoom this is: at 1.1x, a node at the far edge
   * of the panel drifts by at most ~10% of its distance from the focused
   * node, not by however far that node happened to sit from center. Clears
   * to the identity view (scale 1, no pan) when focus is null. World-space,
   * eased toward in draw(). */
  computeCameraTarget() {
    const n = this.focus ? this.nodes.find((x) => x.id === this.focus) : undefined;
    if (!n || !this.related || !this.W || !this.H) {
      this.camTX = 0;
      this.camTY = 0;
      this.camTScale = 1;
      return;
    }
    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity;
    this.nodes.forEach((rn) => {
      if (!this.related!.has(rn.id)) {
        return;
      }
      minX = Math.min(minX, rn.lx);
      minY = Math.min(minY, rn.ty);
      maxX = Math.max(maxX, rn.rx);
      maxY = Math.max(maxY, rn.by);
    });
    const pad = 64;
    const scale = Number.isFinite(minX)
      ? clamp(Math.min(this.W / (maxX - minX + pad * 2), this.H / (maxY - minY + pad * 2)), 1, 1.1)
      : 1;
    this.camTScale = scale;
    this.camTX = n.x - n.x * scale;
    this.camTY = n.y - n.y * scale;
  }

  toWorld(mx: number, my: number): [number, number] {
    return [(mx - this.camX) / this.camScale, (my - this.camY) / this.camScale];
  }

  resize() {
    const host = this.cv.parentElement;
    if (!host) {
      return;
    }
    const r = host.getBoundingClientRect();
    if (!r.width || !r.height) {
      return;
    }
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.W = Math.round(r.width);
    this.H = Math.round(r.height);
    this.cv.width = Math.round(this.W * this.dpr);
    this.cv.height = Math.round(this.H * this.dpr);
    this.layout();
    this.tick();
  }

  layout() {
    const d = this.d;
    if (!d) {
      return;
    }
    const W = this.W,
      H = this.H;
    const padL = 10,
      padR = 10,
      padT = 34,
      padB = 40;
    const colW = (W - padL - padR) / PHASES.length;
    // Floor raised from 84 -> 108: at 84 the label area (`nodeW - 44`, see
    // draw()) drops under 40px, which clips even short labels like "3 tasks"
    // or "cycle 0" to unreadable 4-character fragments at common desktop
    // widths where 6 phase columns share the graph panel with the fixed-width
    // score and timeline rails either side of it.
    const nodeW = clamp(colW - 42, 108, 176);
    /* A crowded column (the review loop stacks a lens row, a judge and its
     * fix attempts for every cycle) can need more rows than the panel is tall.
     * At the full 46px node height with its 18px gap that overflowed the panel
     * and, because each column is centered, clipped its TOP rows off the
     * canvas. So the node height is chosen from the busiest column: full size
     * when every column fits, otherwise a compact single-line node (see
     * draw()) sized so the busiest column fits, never below 22px. */
    const availH = H - padT - padB;
    const rowCount = (pid: string) =>
      new Set(d.mains.filter((s) => s.phase === pid).map((s) => s.groupId ?? s.id)).size +
      d.run.pending.filter((p) => p.phase === pid).length;
    const maxRows = Math.max(1, ...PHASES.map((ph) => rowCount(ph.id)));
    const FULL_H = 46,
      FULL_GAP = 18,
      COMPACT_GAP = 12;
    const fitsFull = maxRows * FULL_H + (maxRows - 1) * FULL_GAP <= availH;
    const nodeH = fitsFull
      ? FULL_H
      : clamp(Math.floor((availH - (maxRows - 1) * COMPACT_GAP) / maxRows), 22, 40);
    const minGap = fitsFull ? FULL_GAP : COMPACT_GAP;
    this.nodeW = nodeW;
    this.nodeH = nodeH;
    this.compact = !fitsFull;
    this.padT = padT;
    this.padB = padB;
    this.colW = colW;
    this.padL = padL;
    const order = new Map<string, number>();
    d.stages.forEach((s, i) => order.set(s.id, i));
    const nodes: GraphNode[] = [];
    const byStage = new Map<string, GraphNode>();
    const ghosts: GhostNode[] = [];
    PHASES.forEach((ph, pi) => {
      const mains = d.mains.filter((s) => s.phase === ph.id);
      const cx = padL + colW * pi + colW / 2;
      const avail = H - padT - padB;
      // The fixed skeleton's next stage(s) that fall in this column and
      // haven't started at all yet (see `computePending`) - folded into the
      // same row count/spacing math as the real rows below, appended after
      // them, so a column mixing an already-run stage with a not-yet-started
      // one (e.g. `review` done, `judge` still pending, both in
      // "review-loop") stacks both with the identical vertical rhythm rather
      // than needing a second, parallel layout scheme.
      const pendingHere = d.run.pending.filter((p) => p.phase === ph.id);

      /* Stages that actually ran concurrently under `parallel()` (locate's 3
       * axes, a judge cycle's 2-4 review lenses) share a `groupId` and get one
       * shared row instead of one row each, so the group occupies the same
       * vertical footprint a single stacked row would have - `s.groupId ??
       * s.id` is a unique key for every ungrouped stage, so it becomes a
       * singleton group of its own and produces the exact one-per-row math
       * this replaces. A run parsed via the pre-nodes.jsonl fallback path
       * (`lib/parse-run.ts`) never sets `groupId` on any stage, so every one
       * of its stages takes this singleton path unconditionally - old runs
       * lay out pixel-identical to before this change. */
      const groups = new Map<string, Stage[]>();
      mains.forEach((s) => {
        const key = s.groupId ?? s.id;
        const list = groups.get(key);
        if (list) {
          list.push(s);
        } else {
          groups.set(key, [s]);
        }
      });
      const rows = [...groups.values()];

      const n = rows.length + pendingHere.length;
      const gapY = n > 1 ? clamp((avail - n * nodeH) / (n - 1), minGap, 104) : 0;
      const total = n * nodeH + (n - 1) * gapY;
      // Never start above the top pad, even if the column still overflows.
      let y = padT + Math.max(0, (avail - total) / 2) + nodeH / 2;

      rows.forEach((row) => {
        const k = row.length;
        /* A lone stage (every stage on an old run, and most on a new one)
         * keeps the exact singleton envelope - `nodeW`, clamped to [108,176]
         * - centered on the column, unchanged from before. A real sibling
         * group instead spreads across most of the column's width (uncapped
         * by the singleton ceiling, since this is splitting that width `k`
         * ways rather than claiming it for one node), each sibling getting a
         * narrower slot with a small gap between; `fit()` (used unchanged in
         * draw()) already truncates any label that no longer fits the
         * narrower slot, so no new truncation scheme is needed here. */
        const rowW = k === 1 ? nodeW : Math.max(colW - 24, nodeW);
        const slotGap = 6;
        const slotW = k === 1 ? nodeW : Math.max(30, (rowW - slotGap * (k - 1)) / k);
        const spanW = slotW * k + slotGap * (k - 1);
        const rowLeft = cx - spanW / 2;
        row.forEach((s, i) => {
          const nx = rowLeft + slotW / 2 + i * (slotW + slotGap);
          const node: GraphNode = {
            id: s.id,
            s,
            type: s.type,
            phase: ph.id,
            pi,
            x: nx,
            y,
            w: slotW,
            h: nodeH,
            lx: nx - slotW / 2,
            rx: nx + slotW / 2,
            ty: y - nodeH / 2,
            by: y + nodeH / 2,
            revIdx: order.get(s.id) ?? 0,
            short: shortOf(s),
            micro: microOf(s, d),
            gap: !!s.detail?.evidenceGap,
            status: s.status,
            groupSize: k > 1 ? k : undefined,
            groupSpan: k > 1 && i === 0 ? { lx: rowLeft, rx: rowLeft + spanW } : undefined,
          };
          nodes.push(node);
          byStage.set(s.id, node);
        });
        y += nodeH + gapY;
      });

      pendingHere.forEach((p) => {
        ghosts.push({
          id: p.id,
          label: p.label,
          x: cx,
          y,
          w: nodeW,
          h: nodeH,
          lx: cx - nodeW / 2,
          rx: cx + nodeW / 2,
          ty: y - nodeH / 2,
          by: y + nodeH / 2,
        });
        y += nodeH + gapY;
      });
    });
    this.ghosts = ghosts;
    // gates ride their target as a satellite diamond
    d.gates.forEach((g) => {
      const t = g.target ? byStage.get(g.target) : undefined;
      if (!t) {
        return;
      }
      const gh = 10;
      const node: GraphNode = {
        id: g.id,
        s: g,
        type: "gate",
        phase: g.phase,
        pi: t.pi,
        x: t.rx + 13 + gh,
        y: t.y,
        w: gh * 2,
        h: gh * 2,
        lx: t.rx + 13,
        rx: t.rx + 13 + gh * 2,
        ty: t.y - gh,
        by: t.y + gh,
        revIdx: order.get(g.id) ?? 0,
        short: "gate",
        micro: d.run.gateCommand,
        gap: false,
        status: g.status,
        isGate: true,
        of: t,
      };
      t.gate = node;
      nodes.push(node);
      byStage.set(g.id, node);
    });
    this.nodes = nodes;
    this.byStage = byStage;

    // ---- edges ----
    const edges: GraphEdge[] = [];
    const mk = (a: GraphNode, b: GraphNode, pts: [number, number][], kind: GraphEdge["kind"]) => {
      const len = polyLen(pts);
      edges.push({ a, b, pts, len, kind, parts: kind === "stub" ? 0 : len.L > 190 ? 2 : 1 });
    };
    /* Declared parentIds (nodes.jsonl runs) draw real edges - including real
     * fan-in from locate's 3 axes into plan, or review's 2-4 lenses into a
     * judge cycle - instead of inferring a single chain from array adjacency
     * plus a fix->judge/verify type-adjacency heuristic. A run parsed via the
     * pre-nodes.jsonl fallback path carries no parentIds at all (the field is
     * absent, not empty), so it keeps exactly the original inference below -
     * there is nothing declared to read for it. */
    const hasDeclaredEdges = this.nodes.some((n) => !n.isGate && (n.s.parentIds?.length ?? 0) > 0);
    if (hasDeclaredEdges) {
      this.nodes.forEach((b) => {
        if (b.isGate) {
          return;
        }
        for (const parentId of b.s.parentIds ?? []) {
          const a = byStage.get(parentId);
          if (!a || a.isGate) {
            continue;
          }
          if (a.pi === b.pi) {
            const loop = a.type === "fix" && (b.type === "judge" || b.type === "verify");
            if (loop) {
              const x0 = a.lx,
                x1 = b.lx,
                bow = 44;
              mk(a, b, bez([x0, a.y], [x0 - bow, a.y], [x1 - bow, b.y], [x1, b.y], 26), "loop");
            } else {
              const hot =
                (a.type === "judge" && a.status === "fail") ||
                (a.type === "verify" && a.status === "fail");
              mk(
                a,
                b,
                bez([a.x, a.by], [a.x, a.by + 12], [b.x, b.ty - 12], [b.x, b.ty], 10),
                hot ? "hot" : "down",
              );
            }
          } else {
            const dx = Math.max(30, (b.lx - a.rx) * 0.55);
            mk(
              a,
              b,
              bez([a.rx, a.y], [a.rx + dx, a.y], [b.lx - dx, b.y], [b.lx, b.y], 24),
              "cross",
            );
          }
        }
      });
    } else {
      PHASES.forEach((ph) => {
        const list = this.nodes.filter((n) => n.phase === ph.id && !n.isGate);
        for (let i = 0; i < list.length - 1; i++) {
          const a = list[i]!,
            b = list[i + 1]!;
          const loop = a.type === "fix" && (b.type === "judge" || b.type === "verify");
          if (loop) {
            const x0 = a.lx,
              x1 = b.lx,
              bow = 44;
            mk(a, b, bez([x0, a.y], [x0 - bow, a.y], [x1 - bow, b.y], [x1, b.y], 26), "loop");
          } else {
            const hot =
              (a.type === "judge" && a.status === "fail") ||
              (a.type === "verify" && a.status === "fail");
            mk(
              a,
              b,
              bez([a.x, a.by], [a.x, a.by + 12], [b.x, b.ty - 12], [b.x, b.ty], 10),
              hot ? "hot" : "down",
            );
          }
        }
      });
      for (let i = 0; i < PHASES.length - 1; i++) {
        const from = this.nodes.filter((n) => n.phase === PHASES[i]!.id && !n.isGate);
        const to = this.nodes.filter((n) => n.phase === PHASES[i + 1]!.id && !n.isGate);
        if (!from.length || !to.length) {
          continue;
        }
        const a = from.at(-1)!,
          b = to[0]!;
        const dx = Math.max(30, (b.lx - a.rx) * 0.55);
        mk(a, b, bez([a.rx, a.y], [a.rx + dx, a.y], [b.lx - dx, b.y], [b.lx, b.y], 24), "cross");
      }
    }
    for (const g of this.nodes) {
      if (!g.isGate || !g.of) {
        continue;
      }
      mk(
        g.of,
        g,
        [
          [g.of.rx, g.of.y],
          [g.lx, g.y],
        ],
        "stub",
      );
    }
    this.edges = edges;
    this.revealDur = Math.max(700, d.stages.length * 52);
    this.computeRelated();
    this.computeCameraTarget();
  }

  nodeAlpha(n: GraphNode, el: number): number {
    const stag = this.revealDur / Math.max(1, this.d!.stages.length);
    const p = this.motion ? clamp((el - n.revIdx * stag) / 300, 0, 1) : 1;
    let a = p;
    if (this.focus && this.related && !this.related.has(n.id)) {
      a *= 0.26;
    }
    return a;
  }

  path(n: GraphNode, inset = 0) {
    const ctx = this.ctx,
      i = inset;
    const l = n.lx + i,
      r = n.rx - i,
      t = n.ty + i,
      b = n.by - i,
      x = n.x,
      y = n.y;
    ctx.beginPath();
    switch (n.type) {
      case "judge": {
        const k = 13;
        ctx.moveTo(l + k, t);
        ctx.lineTo(r - k, t);
        ctx.lineTo(r, y);
        ctx.lineTo(r - k, b);
        ctx.lineTo(l + k, b);
        ctx.lineTo(l, y);
        ctx.closePath();
        break;
      }
      case "fix": {
        const k = 8;
        ctx.moveTo(l + k, t);
        ctx.lineTo(r - k, t);
        ctx.lineTo(r, t + k);
        ctx.lineTo(r, b - k);
        ctx.lineTo(r - k, b);
        ctx.lineTo(l + k, b);
        ctx.lineTo(l, b - k);
        ctx.lineTo(l, t + k);
        ctx.closePath();
        break;
      }
      case "gate": {
        ctx.moveTo(x, t);
        ctx.lineTo(r, y);
        ctx.lineTo(x, b);
        ctx.lineTo(l, y);
        ctx.closePath();
        break;
      }
      case "pr": {
        const k = 15;
        ctx.moveTo(l, t);
        ctx.lineTo(r - k, t);
        ctx.lineTo(r, y);
        ctx.lineTo(r - k, b);
        ctx.lineTo(l, b);
        ctx.closePath();
        break;
      }
      case "setup":
      case "plan": {
        const k = 10;
        ctx.moveTo(l + k, t);
        ctx.lineTo(r, t);
        ctx.lineTo(r, b);
        ctx.lineTo(l, b);
        ctx.lineTo(l, t + k);
        ctx.closePath();
        break;
      }
      default: {
        ctx.roundRect(l, t, r - l, b - t, n.type === "verify" ? 2 : 5);
      }
    }
  }

  statusColor(n: GraphNode): string {
    if (n.gap && n.status !== "fail") {
      return this.C.gap;
    }
    if (n.status === "fail") {
      return this.C.fail;
    }
    if (n.status === "pass") {
      return this.C.pass;
    }
    if (n.status === "running") {
      return this.C.warn;
    }
    return this.C.ink3;
  }

  start() {
    if (this.raf) {
      return;
    }
    const loop = (now: number) => {
      this.draw(now);
      this.raf = this.motion ? requestAnimationFrame(loop) : 0;
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop() {
    if (this.raf) {
      cancelAnimationFrame(this.raf);
    }
    this.raf = 0;
  }

  tick() {
    if (this.motion) {
      this.start();
    } else {
      this.stop();
      this.draw(performance.now());
    }
  }

  draw(now: number) {
    const d = this.d;
    if (!d || !this.W) {
      return;
    }
    const ctx = this.ctx,
      W = this.W,
      H = this.H,
      el = now - this.t0;
    const C = this.C;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = rgba(C.bg, 1);
    ctx.fillRect(0, 0, W, H);
    const revealing = this.motion && el < this.revealDur;

    // camera: ease current toward target every frame (reduced motion snaps)
    if (this.motion) {
      const k = 0.16;
      this.camX += (this.camTX - this.camX) * k;
      this.camY += (this.camTY - this.camY) * k;
      this.camScale += (this.camTScale - this.camScale) * k;
    } else {
      this.camX = this.camTX;
      this.camY = this.camTY;
      this.camScale = this.camTScale;
    }
    ctx.save();
    ctx.translate(this.camX, this.camY);
    ctx.scale(this.camScale, this.camScale);

    // phase columns
    PHASES.forEach((ph, i) => {
      const x = this.padL + this.colW * i;
      ctx.fillStyle = rgba(C.ph[i], i % 2 ? 0.045 : 0.026);
      ctx.fillRect(x, 0, this.colW, H - this.padB + 8);
      ctx.strokeStyle = rgba(C.line, 0.9);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(Math.round(x) + 0.5, 0);
      ctx.lineTo(Math.round(x) + 0.5, H - this.padB + 8);
      ctx.stroke();
      const n = d.mains.filter((s) => s.phase === ph.id).length;
      ctx.font = "700 9px ui-monospace, Menlo, monospace";
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
      ctx.fillStyle = rgba(C.ph[i], 0.95);
      ctx.fillText([...ph.label].join(" "), x + 11, 17);
      ctx.fillStyle = rgba(C.ink3, 0.8);
      ctx.fillText(n + " stage" + (n === 1 ? "" : "s"), x + 11, 28);
      ctx.fillStyle = rgba(C.ph[i], 0.55);
      ctx.fillRect(x + 11, 21, 26, 1.5);
    });

    // edges
    this.edges.forEach((e) => {
      const aA = this.nodeAlpha(e.a, el),
        aB = this.nodeAlpha(e.b, el);
      const a = Math.min(aA, aB);
      if (a <= 0.01) {
        return;
      }
      const hot = e.kind === "hot";
      const col = hot ? C.fail : e.kind === "loop" ? C.judge : C.lineHi;
      ctx.save();
      ctx.lineWidth = e.kind === "cross" ? 1.7 : 1.3;
      ctx.strokeStyle = rgba(col, (hot ? 0.85 : e.kind === "loop" ? 0.6 : 0.5) * a);
      if (hot || e.kind === "loop") {
        ctx.setLineDash([5, 4]);
        ctx.lineDashOffset = this.motion ? -((now / 42) % 9) : 0;
      }
      ctx.beginPath();
      ctx.moveTo(e.pts[0]![0], e.pts[0]![1]);
      for (let i = 1; i < e.pts.length; i++) {
        ctx.lineTo(e.pts[i]![0], e.pts[i]![1]);
      }
      ctx.stroke();
      ctx.setLineDash([]);
      // arrowhead
      const p = e.pts.at(-1)!,
        q = e.pts.at(-2)!;
      const ang = Math.atan2(p[1] - q[1], p[0] - q[0]);
      ctx.translate(p[0], p[1]);
      ctx.rotate(ang);
      ctx.fillStyle = rgba(col, (hot ? 0.95 : 0.7) * a);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(-6, 3);
      ctx.lineTo(-6, -3);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      // loop marker
      if (e.kind === "loop") {
        const mid = ptAt(e, 0.5);
        ctx.font = "10px ui-monospace, Menlo, monospace";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillStyle = rgba(C.bg, 0.95);
        ctx.fillRect(mid[0] - 7, mid[1] - 7, 14, 14);
        ctx.fillStyle = rgba(C.judge, 0.95 * a);
        ctx.fillText("↻", mid[0], mid[1] + 1);
      }
      // particles
      if (this.motion && !revealing && e.parts) {
        for (let k = 0; k < e.parts; k++) {
          const speed = hot ? 0.00042 : 0.00026;
          const u = (now * speed + k / e.parts + e.a.revIdx * 0.13) % 1;
          const pt = ptAt(e, u);
          const tail = ptAt(e, Math.max(0, u - 0.06));
          const g = ctx.createLinearGradient(tail[0], tail[1], pt[0], pt[1]);
          g.addColorStop(0, rgba(col, 0));
          g.addColorStop(1, rgba(col, 0.9 * a));
          ctx.strokeStyle = g;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(tail[0], tail[1]);
          ctx.lineTo(pt[0], pt[1]);
          ctx.stroke();
          ctx.fillStyle = rgba(hot ? C.fail : C.ink, 0.95 * a);
          ctx.beginPath();
          ctx.arc(pt[0], pt[1], 1.9, 0, 6.284);
          ctx.fill();
        }
      }
    });

    // nodes
    this.nodes.forEach((n) => {
      const a = this.nodeAlpha(n, el);
      if (a <= 0.01) {
        return;
      }
      const sc = this.statusColor(n);
      const isFocus = this.focus === n.id;
      const isHover = this.hover === n.id || this.peek === n.id;
      ctx.save();
      ctx.globalAlpha = 1;
      // fail pulse (motion) / static double ring (reduced)
      if (n.status === "fail") {
        if (this.motion) {
          const ph = (now % 1700) / 1700;
          ctx.strokeStyle = rgba(C.fail, (1 - ph) * 0.42 * a);
          ctx.lineWidth = 1.5;
          this.path(n, -3 - ph * 8);
          ctx.stroke();
        } else {
          ctx.strokeStyle = rgba(C.fail, 0.4 * a);
          ctx.lineWidth = 1;
          this.path(n, -4);
          ctx.stroke();
        }
      }
      // running pulse - same mechanism as the fail pulse above, warn hue,
      // slower cadence so "in progress" reads as calmer than "broken"
      if (n.status === "running") {
        if (this.motion) {
          const ph = (now % 2600) / 2600;
          ctx.strokeStyle = rgba(C.warn, (1 - ph) * 0.42 * a);
          ctx.lineWidth = 1.5;
          this.path(n, -3 - ph * 8);
          ctx.stroke();
        } else {
          ctx.strokeStyle = rgba(C.warn, 0.4 * a);
          ctx.lineWidth = 1;
          this.path(n, -4);
          ctx.stroke();
        }
      }
      // body
      this.path(n);
      ctx.fillStyle = rgba(n.isGate ? C.bg2 : C.bg3, a);
      ctx.fill();
      if (n.gap) {
        ctx.save();
        this.path(n);
        ctx.clip();
        ctx.strokeStyle = rgba(C.gap, 0.2 * a);
        ctx.lineWidth = 1;
        for (let x = n.lx - n.h; x < n.rx + n.h; x += 6) {
          ctx.beginPath();
          ctx.moveTo(x, n.by);
          ctx.lineTo(x + n.h, n.ty);
          ctx.stroke();
        }
        ctx.restore();
      }
      this.path(n);
      ctx.lineWidth = isFocus || isHover ? 2 : 1.2;
      ctx.strokeStyle = rgba(isFocus ? C.warn : sc, (isFocus || isHover ? 1 : 0.72) * a);
      if (n.gap) {
        ctx.setLineDash([4, 3]);
      }
      ctx.stroke();
      ctx.setLineDash([]);
      if (n.type === "verify") {
        this.path(n, 3);
        ctx.lineWidth = 1;
        ctx.strokeStyle = rgba(sc, 0.4 * a);
        ctx.stroke();
      }

      if (n.isGate) {
        ctx.font = "700 8px ui-monospace, Menlo, monospace";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillStyle = rgba(sc, a);
        ctx.fillText(n.status === "pass" ? "✓" : "✕", n.x, n.y + 1);
      } else if (isNarrow(ctx, n)) {
        // A parallel sibling too narrow for chip + label: a short name only,
        // with the status glyph below it (compact: only when not passed).
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.font = "600 9px ui-monospace, Menlo, monospace";
        ctx.fillStyle = rgba(C.ink, a);
        const chars = Math.floor((n.w - 4) / ctx.measureText("0").width);
        const mark = n.status === "pass" ? "✓" : n.status === "fail" ? "✕" : "…";
        const name = narrowLabel(n.short, this.compact && n.status !== "pass" ? chars - 1 : chars);
        if (this.compact) {
          ctx.fillText(n.status === "pass" ? name : name + mark, n.x, n.y);
        } else {
          ctx.fillText(name, n.x, n.ty + 14);
          ctx.fillStyle = rgba(sc, a);
          ctx.fillText(mark, n.x, n.by - 12);
        }
      } else {
        // type chip
        const tag = TYPE_TAG[n.type] || "•";
        ctx.fillStyle = rgba(sc, 0.2 * a);
        const row1 = this.compact ? n.y : n.ty + 14;
        ctx.fillRect(n.lx + 6, row1 - 7, 21, 12);
        ctx.font = "700 8px ui-monospace, Menlo, monospace";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillStyle = rgba(sc, a);
        ctx.fillText(tag, n.lx + 16.5, row1 - 0.5);
        // status glyph
        const statusGlyph: Record<string, string> = { pass: "✓", fail: "✕", running: "…" };
        ctx.textAlign = "right";
        ctx.font = "700 9px ui-monospace, Menlo, monospace";
        ctx.fillStyle = rgba(sc, a);
        ctx.fillText(statusGlyph[n.status] || "•", n.rx - 7, row1 - 0.5);
        // labels
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.font = "600 10.5px ui-monospace, Menlo, monospace";
        ctx.fillStyle = rgba(C.ink, a);
        ctx.fillText(fit(ctx, n.short, n.w - 44), n.lx + 30, row1);
        if (!this.compact) {
          ctx.font = "9px ui-monospace, Menlo, monospace";
          ctx.fillStyle = rgba(n.gap ? C.gap : C.ink3, a);
          ctx.fillText(fit(ctx, n.micro, n.w - (n.gap ? 34 : 16)), n.lx + 8, n.by - 12);
        }
        if (n.gap) {
          ctx.font = "9px ui-monospace, Menlo, monospace";
          ctx.fillStyle = rgba(C.gap, a);
          ctx.textAlign = "right";
          ctx.fillText("▨", this.compact ? n.rx - 20 : n.rx - 8, this.compact ? n.y : n.by - 12);
        }
      }
      // "these ran together" cue for a small-multiples row: a thin shared
      // bracket under the group, drawn once from its leftmost sibling (the
      // only node carrying `groupSpan`) - reuses the existing line/label
      // primitives rather than a new visual vocabulary.
      if (n.groupSpan) {
        ctx.strokeStyle = rgba(C.lineHi, 0.55 * a);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(n.groupSpan.lx, n.by + 4.5);
        ctx.lineTo(n.groupSpan.rx, n.by + 4.5);
        ctx.stroke();
        ctx.font = "9px ui-monospace, Menlo, monospace";
        ctx.textAlign = "center";
        ctx.textBaseline = "top";
        ctx.fillStyle = rgba(C.ink3, 0.85 * a);
        if (!this.compact) {
          const mid = (n.groupSpan.lx + n.groupSpan.rx) / 2;
          ctx.fillText(n.groupSize + " in parallel", mid, n.by + 6);
        }
      }
      // focus reticle
      if (isFocus) {
        const os = this.motion ? 6 + Math.sin(now / 320) * 2 : 7,
          L = 9;
        ctx.strokeStyle = rgba(C.warn, 0.95);
        ctx.lineWidth = 1.6;
        const corners: [number, number, number, number][] = [
          [n.lx - os, n.ty - os, 1, 1],
          [n.rx + os, n.ty - os, -1, 1],
          [n.lx - os, n.by + os, 1, -1],
          [n.rx + os, n.by + os, -1, -1],
        ];
        corners.forEach(([x, y, sx, sy]) => {
          ctx.beginPath();
          ctx.moveTo(x + sx * L, y);
          ctx.lineTo(x, y);
          ctx.lineTo(x, y + sy * L);
          ctx.stroke();
        });
      }
      ctx.restore();
    });

    // pending-stage ghosts - dashed, unfilled placeholders for `d.run.pending`
    // (see `GhostNode`). Fixed opacity, no reveal stagger: they have no
    // `revIdx`/timeline position to stagger from, and unlike a real node they
    // never "arrive," so easing them in would imply a start time that was
    // never recorded. Deliberately no status glyph, type chip, or gate
    // satellite - and `ink3` rather than `C.gap`, since `gap` means "recorded
    // as missing," not "hasn't happened yet."
    this.ghosts.forEach((g) => {
      ctx.save();
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = rgba(C.ink3, 0.4);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(g.lx, g.ty, g.w, g.h, 5);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.font = "600 10.5px ui-monospace, Menlo, monospace";
      ctx.fillStyle = rgba(C.ink3, 0.6);
      ctx.fillText(fit(ctx, g.label, g.w - 20), g.lx + 10, this.compact ? g.y : g.ty + 14);
      if (!this.compact) {
        ctx.font = "9px ui-monospace, Menlo, monospace";
        ctx.fillStyle = rgba(C.ink3, 0.45);
        ctx.fillText("not started yet", g.lx + 10, g.by - 12);
      }
      ctx.restore();
    });

    // scan sweep during reveal
    if (revealing) {
      const p = el / this.revealDur;
      const x = this.padL + p * (W - this.padL - 10);
      const g = ctx.createLinearGradient(x - 60, 0, x + 6, 0);
      g.addColorStop(0, rgba(C.fix, 0));
      g.addColorStop(1, rgba(C.fix, 0.16));
      ctx.fillStyle = g;
      ctx.fillRect(x - 60, 0, 66, H - this.padB + 8);
      ctx.fillStyle = rgba(C.fix, 0.7);
      ctx.fillRect(x, 0, 1.5, H - this.padB + 8);
    }
    ctx.restore();
  }

  _pick(mx: number, my: number): GraphNode | null {
    for (let i = this.nodes.length - 1; i >= 0; i--) {
      const n = this.nodes[i]!;
      if (mx >= n.lx - 3 && mx <= n.rx + 3 && my >= n.ty - 3 && my <= n.by + 3) {
        return n;
      }
    }
    return null;
  }

  _mm(ev: MouseEvent) {
    const r = this.cv.getBoundingClientRect();
    const mx = ev.clientX - r.left,
      my = ev.clientY - r.top;
    const [wx, wy] = this.toWorld(mx, my);
    const n = this._pick(wx, wy);
    this.hover = n ? n.id : null;
    this.cv.style.cursor = n ? "pointer" : "default";
    if (n) {
      const s = n.s,
        t = this.tip;
      t.innerHTML =
        "<b>" +
        esc(s.label) +
        "</b><p>" +
        esc(s.summary || "") +
        "</p>" +
        '<div class="r">' +
        statusBadgeHtml(s.status) +
        '<span class="lens">' +
        esc(TYPE_NAME[s.type] || s.type) +
        "</span>" +
        (s.at
          ? '<span class="lens">' + esc(fmtClock(s.at) ?? "") + "</span>"
          : '<span class="lens">time not recorded</span>') +
        (s.model
          ? '<span class="lens">' + esc(s.model) + (s.effort ? "/" + esc(s.effort) : "") + "</span>"
          : "") +
        (n.gap ? gapBadgeHtml("artifact missing") : "") +
        "</div>";
      t.dataset.on = "1";
      const tw = t.offsetWidth,
        th = t.offsetHeight;
      t.style.left = clamp(mx + 16, 4, this.W - tw - 6) + "px";
      t.style.top = clamp(my - th - 10, 4, this.H - th - 40) + "px";
    } else {
      this.tip.dataset.on = "0";
    }
    if (!this.motion) {
      this.draw(performance.now());
    }
  }

  _ml() {
    this.hover = null;
    this.tip.dataset.on = "0";
    if (!this.motion) {
      this.draw(performance.now());
    }
  }

  _cl(ev: MouseEvent) {
    const r = this.cv.getBoundingClientRect();
    const [wx, wy] = this.toWorld(ev.clientX - r.left, ev.clientY - r.top);
    const n = this._pick(wx, wy);
    if (this.onPick) {
      this.onPick(n ? n.id : null);
    }
  }
}

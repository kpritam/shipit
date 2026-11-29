import { PHASE_RGB } from "@/lib/constants";

/**
 * Canvas can't read CSS custom properties, so every color a `<canvas>` paints
 * has to be resolved to concrete RGB first. Direct port of the prototype's
 * color-resolution module (an earlier control-room prototype, not included
 * in this repo): a 1x1 probe canvas resolves any CSS color string (including
 * `oklch()`) to `[r,g,b]`, falling back to a hand-picked table for engines
 * that can't parse the color at all. The probe is created lazily (not at
 * module scope) because this module gets pulled into the server render pass
 * of the "use client" canvas components that import it, where `document`
 * doesn't exist yet.
 */

const FALLBACK: Record<string, [number, number, number]> = {
  "oklch(0.152 0.018 258)": [20, 22, 30],
  "oklch(0.196 0.020 258)": [27, 30, 40],
  "oklch(0.243 0.022 258)": [36, 40, 52],
  "oklch(0.292 0.024 258)": [45, 50, 65],
  "oklch(0.318 0.022 258)": [51, 56, 73],
  "oklch(0.430 0.030 258)": [75, 82, 102],
  "oklch(0.952 0.010 258)": [236, 237, 243],
  "oklch(0.790 0.018 258)": [179, 183, 197],
  "oklch(0.662 0.020 258)": [139, 144, 161],
  "oklch(0.800 0.150 158)": [70, 214, 154],
  "oklch(0.678 0.205 25)": [239, 85, 64],
  "oklch(0.828 0.152 78)": [232, 166, 60],
  "oklch(0.745 0.150 300)": [193, 136, 238],
  "oklch(0.800 0.125 212)": [79, 201, 221],
  "oklch(0.700 0.045 258)": [144, 150, 168],
  "oklch(0.740 0.095 252)": [140, 168, 214],
  "oklch(0.805 0.125 200)": [86, 203, 216],
  "oklch(0.815 0.105 138)": [124, 210, 152],
  "oklch(0.780 0.130 255)": [143, 172, 244],
  "oklch(0.805 0.130 215)": [80, 202, 231],
  "oklch(0.825 0.110 175)": [93, 214, 196],
  "oklch(0.845 0.130 110)": [199, 208, 96],
  "oklch(0.745 0.150 340)": [239, 130, 189],
};

let _probe: CanvasRenderingContext2D | null = null;
const _ccache = new Map<string, [number, number, number]>();

function getProbe(): CanvasRenderingContext2D | null {
  if (_probe) {
    return _probe;
  }
  if (typeof document === "undefined") {
    return null;
  }
  _probe = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  return _probe;
}

export function rgb(css: string | undefined | null): [number, number, number] {
  if (!css) {
    return [150, 150, 160];
  }
  const cached = _ccache.get(css);
  if (cached) {
    return cached;
  }
  const probe = getProbe();
  let out: [number, number, number];
  if (probe) {
    try {
      probe.fillStyle = "#010203";
      probe.fillStyle = css;
      if (probe.fillStyle === "#010203") {
        out = FALLBACK[css] ?? [150, 150, 160];
      } else {
        probe.clearRect(0, 0, 1, 1);
        probe.fillRect(0, 0, 1, 1);
        const d = probe.getImageData(0, 0, 1, 1).data;
        out = [d[0]!, d[1]!, d[2]!];
      }
    } catch {
      out = FALLBACK[css] ?? [150, 150, 160];
    }
  } else {
    out = FALLBACK[css] ?? [150, 150, 160];
  }
  _ccache.set(css, out);
  return out;
}

export function rgba(css: string | undefined | null, a: number): string {
  const c = rgb(css);
  return `rgba(${c[0]},${c[1]},${c[2]},${a})`;
}

/** Shape of the prototype's global `C` token readout - one instance per
 * canvas component instead of a shared global, per the porting brief. */
export interface ColorTokens {
  bg: string;
  bg2: string;
  bg3: string;
  bg4: string;
  line: string;
  lineHi: string;
  ink: string;
  ink2: string;
  ink3: string;
  pass: string;
  fail: string;
  warn: string;
  judge: string;
  fix: string;
  gap: string;
  s: string[];
  ph: string[];
}

const cssv = (k: string): string =>
  getComputedStyle(document.documentElement).getPropertyValue(k).trim();

export function readTokens(): ColorTokens {
  return {
    bg: cssv("--bg"),
    bg2: cssv("--bg-2"),
    bg3: cssv("--bg-3"),
    bg4: cssv("--bg-4"),
    line: cssv("--line"),
    lineHi: cssv("--line-hi"),
    ink: cssv("--ink"),
    ink2: cssv("--ink-2"),
    ink3: cssv("--ink-3"),
    pass: cssv("--pass"),
    fail: cssv("--fail"),
    warn: cssv("--warn"),
    judge: cssv("--judge"),
    fix: cssv("--fix"),
    gap: cssv("--gap"),
    s: [cssv("--s1"), cssv("--s2"), cssv("--s3"), cssv("--s4"), cssv("--s5")],
    ph: PHASE_RGB,
  };
}

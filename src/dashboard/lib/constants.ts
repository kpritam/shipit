/** Shared vocabulary ported verbatim from the control-room prototype so every
 * component (panels, canvases, badges) reads the same source of truth. */

export interface PhaseDef {
  id: "kickoff" | "implement" | "cleanup" | "review-loop" | "verify" | "ship";
  label: string;
  hue: string; // CSS var(), for DOM styles
}

export const PHASES: PhaseDef[] = [
  { id: "kickoff", label: "KICKOFF", hue: "var(--ph-kickoff)" },
  { id: "implement", label: "IMPLEMENT", hue: "var(--ph-implement)" },
  { id: "cleanup", label: "CLEANUP", hue: "var(--ph-cleanup)" },
  { id: "review-loop", label: "REVIEW LOOP", hue: "var(--ph-review)" },
  { id: "verify", label: "VERIFY", hue: "var(--ph-verify)" },
  { id: "ship", label: "SHIP", hue: "var(--ph-ship)" },
];

/** Same hues, resolved as literal oklch() strings for canvas fillStyle use
 * (canvas can't read CSS custom properties). Order matches `PHASES`. */
export const PHASE_RGB = [
  "oklch(0.740 0.095 252)",
  "oklch(0.805 0.125 200)",
  "oklch(0.815 0.105 138)",
  "oklch(0.745 0.150 300)",
  "oklch(0.828 0.152 78)",
  "oklch(0.800 0.150 158)",
];

export interface ScoreKeyDef {
  k: "criteria_met" | "correctness" | "fits_codebase" | "simplicity" | "test_value";
  short: string;
  abbr: string;
}

export const SCORE_KEYS: ScoreKeyDef[] = [
  { k: "criteria_met", short: "CRITERIA", abbr: "CRIT" },
  { k: "correctness", short: "CORRECT", abbr: "CORR" },
  { k: "fits_codebase", short: "FITS REPO", abbr: "FITS" },
  { k: "simplicity", short: "SIMPLICITY", abbr: "SIMP" },
  { k: "test_value", short: "TEST VALUE", abbr: "TEST" },
];

export const TYPE_TAG: Record<string, string> = {
  setup: "SET",
  locate: "LOC",
  plan: "PLN",
  implement: "IMP",
  gate: "G",
  deslop: "SLP",
  "deslop-tests": "TSL",
  review: "REV",
  judge: "JDG",
  fix: "FIX",
  verify: "VRF",
  pr: "PR",
};

export const TYPE_NAME: Record<string, string> = {
  setup: "setup",
  locate: "locate",
  plan: "plan",
  implement: "implement",
  gate: "gate",
  deslop: "deslop",
  "deslop-tests": "deslop tests",
  review: "review",
  judge: "judge",
  fix: "fix",
  verify: "verify",
  pr: "pull request",
};

export const TAG_COLOR: Record<string, string> = {
  judge: "var(--judge)",
  fix: "var(--fix)",
  verify: "var(--warn)",
  gate: "var(--pass)",
  implement: "var(--ph-implement)",
  deslop: "var(--ph-cleanup)",
  "deslop-tests": "var(--ph-cleanup)",
  review: "var(--ph-review)",
  setup: "var(--ph-kickoff)",
  locate: "var(--ph-kickoff)",
  plan: "var(--ph-kickoff)",
  pr: "var(--ph-ship)",
};

export const SEV_ORDER = ["blocker", "major", "minor", "unknown"] as const;
export const SEV_GLYPH: Record<string, string> = {
  blocker: "▲",
  major: "◆",
  minor: "▪",
  unknown: "?",
};

"use client";

import { useEffect, useRef } from "react";
import { clamp, judgeVerdict } from "@/lib/derive";
import { SCORE_KEYS } from "@/lib/constants";
import type { Stage } from "@/lib/schema";
import { useMotion } from "../providers";
import { readTokens, rgba } from "./canvas-colors";

/**
 * Direct port of the prototype's `drawTrajectory(cv, judges)` - the score
 * trajectory sparkline in the console's score panel. Redraws whenever the
 * judge cycles change or `motion` flips (turning motion off makes the next
 * draw instant instead of animated, matching the prototype's `dur` gate).
 */
export function TrajectoryChart({ judges }: { judges: Stage[] }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { motion } = useMotion();

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) {
      return;
    }
    const ctx = cv.getContext("2d");
    if (!ctx) {
      return;
    }
    const C = readTokens();

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = cv.clientWidth || 280,
      H = 92;
    cv.width = Math.round(W * dpr);
    cv.height = Math.round(H * dpr);
    const padL = 26,
      padR = 10,
      padT = 12,
      padB = 18;
    const lo = 0.6,
      hi = 1;
    const xs = judges.map(
      (_, i) =>
        padL +
        (judges.length === 1
          ? (W - padL - padR) / 2
          : (i * (W - padL - padR)) / (judges.length - 1)),
    );
    const yOf = (v: number) => padT + (1 - (clamp(v, lo, hi) - lo) / (hi - lo)) * (H - padT - padB);
    const t0 = performance.now();
    const dur = motion ? 780 : 0;
    let raf = 0;

    const frame = (now: number) => {
      const p = dur ? clamp((now - t0) / dur, 0, 1) : 1;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = rgba(C.bg, 1);
      ctx.fillRect(0, 0, W, H);
      ctx.font = "8px ui-monospace, Menlo, monospace";
      ctx.textBaseline = "middle";
      ctx.textAlign = "right";
      [0.6, 0.7, 0.8, 0.9, 1].forEach((v) => {
        const y = yOf(v);
        ctx.strokeStyle = rgba(C.line, v === 1 ? 0.9 : 0.55);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(padL, Math.round(y) + 0.5);
        ctx.lineTo(W - padR, Math.round(y) + 0.5);
        ctx.stroke();
        ctx.fillStyle = rgba(C.ink3, 0.9);
        ctx.fillText(v.toFixed(1), padL - 4, y);
      });
      ctx.textAlign = "center";
      judges.forEach((j, i) => {
        const x = xs[i]!;
        ctx.strokeStyle = rgba(C.line, 0.5);
        ctx.beginPath();
        ctx.moveTo(x, padT - 4);
        ctx.lineTo(x, H - padB);
        ctx.stroke();
        const verdict = judgeVerdict(j);
        ctx.fillStyle = rgba(verdict ? C[verdict] : C.ink3, 0.95);
        const mark = verdict === "pass" ? "✓" : verdict === "fail" ? "✕" : "…";
        ctx.fillText(`${mark} c${j.cycle}`, x, H - padB + 8);
      });
      SCORE_KEYS.forEach((sk, si) => {
        const pts: [number, number][] = judges.map((j, i) => [
          xs[i]!,
          yOf(j.detail?.scores?.[sk.k] ?? 0),
        ]);
        const shown = 1 + (pts.length - 1) * p;
        ctx.strokeStyle = rgba(C.s[si], 0.92);
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        for (let i = 0; i < pts.length; i++) {
          if (i + 1 > shown) {
            const f = shown - i;
            if (f > 0) {
              const a = pts[i - 1]!,
                b = pts[i]!;
              ctx.lineTo(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f);
            }
            break;
          }
          if (i === 0) {
            ctx.moveTo(pts[0]![0], pts[0]![1]);
          } else {
            ctx.lineTo(pts[i]![0], pts[i]![1]);
          }
        }
        ctx.stroke();
        pts.forEach((pt, i) => {
          if (i + 1 > shown) {
            return;
          }
          ctx.fillStyle = rgba(C.bg, 1);
          ctx.beginPath();
          ctx.arc(pt[0], pt[1], 3.4, 0, 6.284);
          ctx.fill();
          ctx.fillStyle = rgba(C.s[si], 1);
          ctx.beginPath();
          ctx.arc(pt[0], pt[1], 2.2, 0, 6.284);
          ctx.fill();
        });
      });
      if (p < 1) {
        raf = requestAnimationFrame(frame);
      }
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [judges, motion]);

  return (
    <div className="traj">
      <canvas ref={canvasRef} aria-label="score trajectory across judge cycles" />
    </div>
  );
}

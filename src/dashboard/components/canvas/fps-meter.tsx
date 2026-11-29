"use client";

import { useEffect, useRef, useState } from "react";
import { clamp } from "@/lib/derive";
import { useMotion } from "../providers";
import { readTokens, rgba } from "./canvas-colors";

/**
 * Direct port of the prototype's fps loop (section 6) - real render-rate
 * telemetry, not simulated. `html[data-motion="off"] .fps{display:none}` in
 * globals.css already hides this when motion is off; this component only
 * needs to stop the rAF loop so it's not wasting cycles while hidden.
 */
export function FpsMeter() {
  const { motion } = useMotion();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const histRef = useRef<number[] | null>(null);
  if (histRef.current === null) {
    histRef.current = Array.from({ length: 56 }, () => 60);
  }
  const [fps, setFps] = useState<number | null>(null);
  const [low, setLow] = useState(false);

  useEffect(() => {
    if (!motion) {
      return;
    }
    const cv = canvasRef.current;
    if (!cv) {
      return;
    }
    const ctx = cv.getContext("2d");
    if (!ctx) {
      return;
    }
    const C = readTokens();
    const hist = histRef.current!;

    let lastT = performance.now();
    let acc = 0;
    let frames = 0;
    let raf = 0;

    const loop = (now: number) => {
      const dt = now - lastT;
      lastT = now;
      acc += dt;
      frames++;
      if (acc >= 220) {
        const f = Math.round((frames * 1000) / acc);
        hist.push(f);
        hist.shift();
        setFps(f);
        setLow(f < 50);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, 112, 32);
        ctx.fillStyle = rgba(C.bg, 1);
        ctx.fillRect(0, 0, 112, 32);
        ctx.strokeStyle = rgba(C.line, 1);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, 32 - (50 / 70) * 32);
        ctx.lineTo(112, 32 - (50 / 70) * 32);
        ctx.stroke();
        hist.forEach((v, i) => {
          const h = clamp((v / 70) * 32, 1, 32);
          ctx.fillStyle = rgba(v < 50 ? C.warn : C.pass, 0.85);
          ctx.fillRect(i * 2, 32 - h, 1.4, h);
        });
        acc = 0;
        frames = 0;
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [motion]);

  return (
    <div className="fps" title="render frame rate">
      <span className="lbl">fps</span>
      <b data-low={low ? "1" : "0"}>{fps ?? "--"}</b>
      <canvas ref={canvasRef} width={112} height={32} aria-hidden="true" />
    </div>
  );
}

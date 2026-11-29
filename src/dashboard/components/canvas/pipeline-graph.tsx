"use client";

import { useEffect, useRef } from "react";
import type { DerivedRun } from "@/lib/derive";
import { useGraphPeek } from "@/components/console/graph-peek";
import { useMotion } from "../providers";
import { GraphLegend } from "./graph-legend";
import { PipelineGraph } from "./pipeline-graph-class";

/**
 * React wrapper around the ported `PipelineGraph` canvas class. Owns one
 * instance for the component's lifetime (constructed on mount, destroyed on
 * unmount - the exact equivalent of the prototype's `teardownGraph()`), and
 * feeds it `derived`/`focusId`/`motion` changes exactly like the prototype's
 * own imperative wiring did.
 */
export function PipelineGraphPanel({
  derived,
  focusId,
  onPick,
}: {
  derived: DerivedRun;
  focusId: string | null;
  onPick: (id: string | null) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const graphRef = useRef<PipelineGraph | null>(null);
  const onPickRef = useRef(onPick);
  useEffect(() => {
    onPickRef.current = onPick;
  }, [onPick]);
  const { motion } = useMotion();
  const { peekId } = useGraphPeek();

  useEffect(() => {
    const canvas = canvasRef.current,
      tip = tipRef.current;
    if (!canvas || !tip) {
      return;
    }
    const graph = new PipelineGraph(canvas, tip);
    graph.onPick = (id) => onPickRef.current(id);
    graphRef.current = graph;
    const onResize = () => graph.resize();
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      graph.destroy();
      graphRef.current = null;
    };
  }, []);

  useEffect(() => {
    graphRef.current?.setRun(derived);
  }, [derived]);

  useEffect(() => {
    graphRef.current?.setFocus(focusId);
  }, [focusId]);

  useEffect(() => {
    graphRef.current?.setPeek(peekId);
  }, [peekId]);

  useEffect(() => {
    const graph = graphRef.current;
    if (!graph) {
      return;
    }
    graph.motion = motion;
    graph.tick();
  }, [motion]);

  return (
    <section className="pnl a-graph graph">
      <canvas className="graph-cv" ref={canvasRef} />
      <div className="graph-tip" ref={tipRef} />
      <GraphLegend />
    </section>
  );
}

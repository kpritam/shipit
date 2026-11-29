"use client";

import { createContext, useCallback, useContext, useMemo, useState } from "react";

/** Non-navigating cross-highlight between the ledger and the pipeline graph.
 * Hovering a "judge says" / "fix did" card sets `peekId` to that stage's id;
 * the graph renders it with the same visual weight as a mouse hover, with no
 * camera movement and no URL change - a lightweight preview, distinct from
 * the committed `?stage=` focus that a click sets. */
interface PeekState {
  peekId: string | null;
  setPeek: (id: string | null) => void;
}
const GraphPeekContext = createContext<PeekState | null>(null);

export function GraphPeekProvider({ children }: { children: React.ReactNode }) {
  const [peekId, setPeekId] = useState<string | null>(null);
  const setPeek = useCallback((id: string | null) => setPeekId(id), []);
  const value = useMemo(() => ({ peekId, setPeek }), [peekId, setPeek]);
  return <GraphPeekContext.Provider value={value}>{children}</GraphPeekContext.Provider>;
}

export function useGraphPeek(): PeekState {
  const ctx = useContext(GraphPeekContext);
  if (!ctx) {
    throw new Error("useGraphPeek must be used inside <GraphPeekProvider>");
  }
  return ctx;
}

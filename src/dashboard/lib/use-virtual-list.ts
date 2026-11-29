"use client";

import { useEffect, useMemo, useRef, useState } from "react";

/**
 * Minimal windowed-rendering hook, dependency-free per DESIGN.md's "no new
 * dependency without asking" rule - this is the "no library required for
 * simple cases" path the app's own design doc leaves open. Prefix-sum offsets
 * + binary search handle the mixed item heights the run registry needs
 * (group headers shorter than rows); a table row list can just return a
 * constant from `getHeight`.
 */
export interface VirtualItem {
  index: number;
  top: number;
}

export function useVirtualList(opts: {
  count: number;
  getHeight: (index: number) => number;
  overscanPx?: number;
}) {
  const { count, getHeight, overscanPx = 600 } = opts;
  const containerRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(0);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) {
      return;
    }
    const onScroll = () => setScrollTop(el.scrollTop);
    const measure = () => setViewportHeight(el.clientHeight);
    el.addEventListener("scroll", onScroll, { passive: true });
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => {
      el.removeEventListener("scroll", onScroll);
      ro.disconnect();
    };
  }, []);

  const offsets = useMemo(() => {
    const arr: number[] = Array.from({ length: count + 1 });
    arr[0] = 0;
    for (let i = 0; i < count; i++) {
      arr[i + 1] = arr[i]! + getHeight(i);
    }
    return arr;
    // getHeight is derived from the same data that determines `count`; a
    // change in row content without a count change (e.g. re-sort) isn't a
    // case this list's callers hit, since services/findings are rebuilt with
    // a fresh array identity whenever the underlying run data changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [count]);

  const total = offsets[count] ?? 0;
  const lo = scrollTop - overscanPx,
    hi = scrollTop + viewportHeight + overscanPx;

  let startIdx = 0,
    endIdx = count;
  {
    let a = 0,
      b = count;
    while (a < b) {
      const m = Math.floor((a + b) / 2);
      if (offsets[m + 1]! <= lo) {
        a = m + 1;
      } else {
        b = m;
      }
    }
    startIdx = a;
    a = startIdx;
    b = count;
    while (a < b) {
      const m = Math.floor((a + b) / 2);
      if (offsets[m]! < hi) {
        a = m + 1;
      } else {
        b = m;
      }
    }
    endIdx = a;
  }

  const items: VirtualItem[] = [];
  for (let i = startIdx; i < endIdx; i++) {
    items.push({ index: i, top: offsets[i]! });
  }

  return { containerRef, items, total };
}

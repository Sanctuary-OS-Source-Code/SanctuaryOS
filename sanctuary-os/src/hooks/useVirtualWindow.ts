import { useState, useEffect, useRef, useCallback, useMemo } from "react";

export interface VirtualWindowOptions {
  /** Total number of items in the dataset. */
  count: number;
  /** Estimated height of a single item/row in pixels (excluding row gap). */
  estimateSize?: number;
  /** Vertical gap between rows in pixels (default: 16). */
  gap?: number;
  /** Number of extra rows to render above and below the viewport (default: 4). */
  overscan?: number;
  /** Minimum item count before virtualization engages (default: 60). */
  threshold?: number;
  /** Explicit column count, or leave undefined to auto-detect from `gridRef` CSS Grid tracks. */
  columns?: number;
  /** Optional item index to keep mounted (e.g., when an inline AccordionDrawer is open on that row). */
  pinnedIndex?: number | null;
  /** Optional explicit scroll container ref; auto-detected from DOM ancestors when omitted. */
  scrollContainerRef?: React.RefObject<HTMLElement | null>;
}

export interface VirtualWindowResult {
  /** Attach to the outer wrapper around `topPadding`, the list/grid container, and `bottomPadding`. */
  containerRef: ((node: HTMLDivElement | null) => void) & { current: HTMLDivElement | null };
  /** Attach to the inner CSS Grid or flex list element to auto-detect column count & row stride. */
  gridRef: ((node: HTMLDivElement | null) => void) & { current: HTMLDivElement | null };
  /** Inclusive start index into `items`. */
  startIndex: number;
  /** Exclusive end index into `items` (`items.slice(startIndex, endIndex)`). */
  endIndex: number;
  /** Spacer height in px to render above the visible slice. */
  topPadding: number;
  /** Spacer height in px to render below the visible slice. */
  bottomPadding: number;
  /** Whether windowing is currently active (`count > threshold`). */
  isVirtualized: boolean;
  /** Resolved number of columns per row. */
  columns: number;
}

function findNearestScrollableAncestor(el: HTMLElement | null): HTMLElement | Window {
  if (typeof window === "undefined" || !el) return typeof window !== "undefined" ? window : (null as any);
  let node: HTMLElement | null = el.parentElement;
  while (node && node !== document.body && node !== document.documentElement) {
    const style = window.getComputedStyle(node);
    const overflowY = style.overflowY || style.overflow || "";
    if (/(auto|scroll|overlay)/i.test(overflowY) && node.clientHeight > 0) {
      return node;
    }
    node = node.parentElement;
  }
  const mainScroll = document.getElementById("sanctuary-main-scroll");
  if (mainScroll && mainScroll.contains(el)) {
    const style = window.getComputedStyle(mainScroll);
    if (/(auto|scroll|overlay)/i.test(style.overflowY || style.overflow || "")) {
      return mainScroll;
    }
  }
  return window;
}

function detectGridColumns(gridEl: HTMLElement | null, explicitColumns?: number): number {
  if (explicitColumns && explicitColumns > 0) return Math.max(1, Math.floor(explicitColumns));
  if (typeof window === "undefined" || !gridEl) return 1;
  const style = window.getComputedStyle(gridEl);
  if (!style.display || !style.display.includes("grid")) return 1;
  const template = style.gridTemplateColumns;
  if (!template || template === "none") return 1;
  const tracks = template
    .trim()
    .split(/\s+/)
    .filter((part) => part && part !== "0px");
  return Math.max(1, tracks.length);
}

export function useVirtualWindow({
  count,
  estimateSize = 220,
  gap = 16,
  overscan = 4,
  threshold = 60,
  columns: explicitColumns,
  pinnedIndex = null,
  scrollContainerRef,
}: VirtualWindowOptions): VirtualWindowResult {
  const containerElRef = useRef<HTMLDivElement | null>(null);
  const gridElRef = useRef<HTMLDivElement | null>(null);
  const [containerNode, setContainerNode] = useState<HTMLDivElement | null>(null);
  const [gridNode, setGridNode] = useState<HTMLDivElement | null>(null);

  const containerRef = useMemo(() => {
    const fn = ((node: HTMLDivElement | null) => {
      containerElRef.current = node;
      fn.current = node;
      setContainerNode((prev) => (prev === node ? prev : node));
    }) as ((node: HTMLDivElement | null) => void) & { current: HTMLDivElement | null };
    fn.current = containerElRef.current;
    return fn;
  }, []);

  const gridRef = useMemo(() => {
    const fn = ((node: HTMLDivElement | null) => {
      gridElRef.current = node;
      fn.current = node;
      setGridNode((prev) => (prev === node ? prev : node));
    }) as ((node: HTMLDivElement | null) => void) & { current: HTMLDivElement | null };
    fn.current = gridElRef.current;
    return fn;
  }, []);

  const isVirtualized = count > threshold;
  const [resolvedColumns, setResolvedColumns] = useState<number>(() =>
    explicitColumns && explicitColumns > 0 ? Math.max(1, Math.floor(explicitColumns)) : 1
  );
  const measuredRowHeightRef = useRef<{ cols: number; estimate: number; stride: number } | null>(null);
  const [calibratedStride, setCalibratedStride] = useState<number | null>(null);
  const minInitialRows = Math.max(6, overscan * 2 + 4);
  const [windowRange, setWindowRange] = useState<{ startRow: number; endRow: number }>(() => ({
    startRow: 0,
    endRow: Math.max(
      minInitialRows,
      Math.ceil(Math.min(Math.max(count, threshold), threshold) / Math.max(1, explicitColumns || 1))
    ),
  }));

  useEffect(() => {
    measuredRowHeightRef.current = null;
    setCalibratedStride(null);
  }, [estimateSize, gap]);

  const effectiveStride = useMemo(() => {
    const fallback = Math.max(32, estimateSize + gap);
    if (
      measuredRowHeightRef.current &&
      measuredRowHeightRef.current.cols === resolvedColumns &&
      measuredRowHeightRef.current.estimate === estimateSize &&
      measuredRowHeightRef.current.stride > 24
    ) {
      return measuredRowHeightRef.current.stride;
    }
    if (calibratedStride && calibratedStride > 24) {
      return calibratedStride;
    }
    return fallback;
  }, [calibratedStride, estimateSize, gap, resolvedColumns]);

  const recompute = useCallback(() => {
    if (!isVirtualized) return;
    const containerEl = containerElRef.current;
    if (!containerEl || typeof window === "undefined") return;

    const cols = detectGridColumns(gridElRef.current, explicitColumns);
    setResolvedColumns((prev) => (prev === cols ? prev : cols));

    const totalRows = Math.max(1, Math.ceil(count / cols));

    // Opportunistically calibrate row stride once per column-layout from rendered DOM rows
    // (supporting `display: contents` wrappers around cards via firstElementChild fallback).
    const gridEl = gridElRef.current;
    if (
      gridEl &&
      gridEl.children.length >= cols &&
      (!measuredRowHeightRef.current ||
        measuredRowHeightRef.current.cols !== cols ||
        measuredRowHeightRef.current.estimate !== estimateSize)
    ) {
      const rawChild = gridEl.children[0] as HTMLElement | undefined;
      if (rawChild) {
        let h = rawChild.getBoundingClientRect().height;
        if (h <= 0 && rawChild.firstElementChild) {
          h = (rawChild.firstElementChild as HTMLElement).getBoundingClientRect().height;
        }
        if (h > 24) {
          const nextStride = Math.round(h + gap);
          measuredRowHeightRef.current = { cols, estimate: estimateSize, stride: nextStride };
          setCalibratedStride((prev) => (prev === nextStride ? prev : nextStride));
        }
      }
    }

    const stride =
      measuredRowHeightRef.current &&
      measuredRowHeightRef.current.cols === cols &&
      measuredRowHeightRef.current.estimate === estimateSize
        ? measuredRowHeightRef.current.stride
        : Math.max(32, estimateSize + gap);

    const scrollTarget: HTMLElement | Window =
      scrollContainerRef?.current || findNearestScrollableAncestor(containerEl);

    const containerRect = containerEl.getBoundingClientRect();
    let viewportTop = 0;
    let viewportHeight = window.innerHeight || 900;

    if (scrollTarget !== window && scrollTarget instanceof HTMLElement) {
      const scrollRect = scrollTarget.getBoundingClientRect();
      viewportTop = scrollRect.top;
      viewportHeight = scrollTarget.clientHeight || scrollRect.height || viewportHeight;
    }

    const visibleStartPx = Math.max(0, viewportTop - containerRect.top);
    const visibleEndPx = Math.max(0, viewportTop + viewportHeight - containerRect.top);

    const nextStartRow = Math.max(0, Math.floor(visibleStartPx / stride) - overscan);
    const nextEndRow = Math.min(
      totalRows,
      Math.max(nextStartRow + overscan * 2 + 2, Math.ceil(visibleEndPx / stride) + overscan)
    );

    setWindowRange((prev) =>
      prev.startRow === nextStartRow && prev.endRow === nextEndRow
        ? prev
        : { startRow: nextStartRow, endRow: nextEndRow }
    );
  }, [count, estimateSize, explicitColumns, gap, isVirtualized, overscan, scrollContainerRef]);

  useEffect(() => {
    if (!isVirtualized || typeof window === "undefined") return;
    const containerEl = containerNode || containerElRef.current;
    if (!containerEl) return;

    const scrollTarget: HTMLElement | Window =
      scrollContainerRef?.current || findNearestScrollableAncestor(containerEl);

    let rafId: number | null = null;
    const scheduleRecompute = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        recompute();
      });
    };

    recompute();
    const initialRaf = window.requestAnimationFrame(() => recompute());

    const handleCardSizeChange = () => {
      measuredRowHeightRef.current = null;
      scheduleRecompute();
    };

    scrollTarget.addEventListener("scroll", scheduleRecompute, { passive: true });
    window.addEventListener("resize", scheduleRecompute, { passive: true });
    window.addEventListener("sanctuary_card_size_changed", handleCardSizeChange);

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(() => {
        measuredRowHeightRef.current = null;
        scheduleRecompute();
      });
      ro.observe(containerEl);
      const gEl = gridNode || gridElRef.current;
      if (gEl && gEl !== containerEl) {
        ro.observe(gEl);
      }
      if (scrollTarget !== window && scrollTarget instanceof HTMLElement) {
        ro.observe(scrollTarget);
      }
    }

    return () => {
      window.cancelAnimationFrame(initialRaf);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      scrollTarget.removeEventListener("scroll", scheduleRecompute);
      window.removeEventListener("resize", scheduleRecompute);
      window.removeEventListener("sanctuary_card_size_changed", handleCardSizeChange);
      if (ro) ro.disconnect();
    };
  }, [containerNode, gridNode, isVirtualized, recompute, scrollContainerRef]);

  // Re-evaluate immediately when item count changes while virtualized
  useEffect(() => {
    if (isVirtualized) {
      recompute();
    }
  }, [count, isVirtualized, recompute]);

  if (!isVirtualized) {
    return {
      containerRef,
      gridRef,
      startIndex: 0,
      endIndex: count,
      topPadding: 0,
      bottomPadding: 0,
      isVirtualized: false,
      columns: resolvedColumns,
    };
  }

  const cols = Math.max(1, resolvedColumns);
  const totalRows = Math.max(1, Math.ceil(count / cols));
  let clampedStartRow = Math.min(windowRange.startRow, Math.max(0, totalRows - 1));
  let clampedEndRow = Math.min(
    totalRows,
    Math.max(clampedStartRow + minInitialRows, windowRange.endRow)
  );

  if (typeof pinnedIndex === "number" && pinnedIndex >= 0 && pinnedIndex < count) {
    const pinnedRow = Math.floor(pinnedIndex / cols);
    if (pinnedRow < clampedStartRow) {
      clampedStartRow = Math.max(0, pinnedRow - 1);
    }
    if (pinnedRow >= clampedEndRow) {
      clampedEndRow = Math.min(totalRows, pinnedRow + 2);
    }
  }

  const startIndex = Math.min(count, clampedStartRow * cols);
  const endIndex = Math.min(count, clampedEndRow * cols);
  const topPadding = clampedStartRow * effectiveStride;
  const bottomPadding = Math.max(0, (totalRows - clampedEndRow) * effectiveStride);

  return {
    containerRef,
    gridRef,
    startIndex,
    endIndex,
    topPadding,
    bottomPadding,
    isVirtualized: true,
    columns: cols,
  };
}

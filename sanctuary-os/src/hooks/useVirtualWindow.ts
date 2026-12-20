import { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo } from "react";

export interface VirtualWindowOptions {
  /** Total number of items in the dataset. */
  count: number;
  /** Estimated height of a single item/row in pixels (excluding row gap). */
  estimateSize?: number;
  /** Fallback vertical gap between rows in pixels when computed CSS rowGap is 0 (default: 22). */
  gap?: number;
  /** Number of extra rows to render above and below the viewport (default: 3). */
  overscan?: number;
  /** Minimum item count before virtualization engages (default: 24). */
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
  /** Exact spacer height in px to render above the visible slice. */
  topPadding: number;
  /** Exact spacer height in px to render below the visible slice. */
  bottomPadding: number;
  /** Whether windowing is currently active (`count > threshold`). */
  isVirtualized: boolean;
  /** Resolved number of columns per row. */
  columns: number;
}

function estimateInitialColumns(explicitColumns?: number): number {
  if (explicitColumns && explicitColumns > 0) return Math.max(1, Math.floor(explicitColumns));
  if (typeof window === "undefined") return 1;
  const w = window.innerWidth || 1280;
  if (w >= 1440) return 4;
  if (w >= 1024) return 3;
  if (w >= 640) return 2;
  return 1;
}

function findNearestScrollableAncestor(el: HTMLElement | null): HTMLElement | Window {
  if (typeof window === "undefined" || !el) return typeof window !== "undefined" ? window : (null as any);
  const mainScroll = document.getElementById("sanctuary-main-scroll");
  if (mainScroll && mainScroll.contains(el) && mainScroll.clientHeight > 0) {
    let cur: HTMLElement | null = el.parentElement;
    while (cur && cur !== mainScroll) {
      const cl = cur.className;
      if (typeof cl === "string" && (cl.includes("overflow-y-auto") || cl.includes("custom-scrollbar"))) {
        if (cur.clientHeight > 0) return cur;
      }
      cur = cur.parentElement;
    }
    return mainScroll;
  }
  let node: HTMLElement | null = el.parentElement;
  while (node && node !== document.body && node !== document.documentElement) {
    const style = window.getComputedStyle(node);
    const overflowY = style.overflowY || style.overflow || "";
    if (/(auto|scroll|overlay)/i.test(overflowY) && node.clientHeight > 0) {
      return node;
    }
    node = node.parentElement;
  }
  return window;
}

function detectGridLayoutMetrics(
  gridEl: HTMLElement | null,
  explicitColumns: number | undefined,
  fallbackGap: number
): { cols: number; rowGap: number } {
  const defaultCols = estimateInitialColumns(explicitColumns);
  if (typeof window === "undefined" || !gridEl) {
    return { cols: defaultCols, rowGap: fallbackGap };
  }
  const style = window.getComputedStyle(gridEl);
  const parsedGap = parseFloat(style.rowGap || style.gap || "");
  const rowGap = Number.isFinite(parsedGap) && parsedGap >= 0 ? parsedGap : fallbackGap;

  if (explicitColumns && explicitColumns > 0) {
    return { cols: Math.max(1, Math.floor(explicitColumns)), rowGap };
  }
  if (!style.display || !style.display.includes("grid")) {
    return { cols: 1, rowGap };
  }
  const template = style.gridTemplateColumns;
  if (!template || template === "none") {
    return { cols: defaultCols, rowGap };
  }
  const tracks = template
    .trim()
    .split(/\s+/)
    .filter((part) => part && part !== "0px");
  return { cols: Math.max(1, tracks.length), rowGap };
}

export function useVirtualWindow({
  count,
  estimateSize = 220,
  gap = 22,
  overscan = 3,
  threshold = 24,
  columns: explicitColumns,
  pinnedIndex = null,
  scrollContainerRef,
}: VirtualWindowOptions): VirtualWindowResult {
  const containerElRef = useRef<HTMLDivElement | null>(null);
  const gridElRef = useRef<HTMLDivElement | null>(null);
  const scrollTargetRef = useRef<HTMLElement | Window | null>(null);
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
    estimateInitialColumns(explicitColumns)
  );
  const resolvedColumnsRef = useRef<number>(resolvedColumns);
  const computedGapRef = useRef<number>(gap);
  const layoutMeasuredRef = useRef<boolean>(false);

  // Per-row measured content heights (excluding gap). Unmeasured rows use a locked baseline
  // (`lockedDefaultHeightRef`) seeded once from the initial top batch so unmeasured rows above
  // `startRow` NEVER oscillate `topPadding` while scrolling.
  const rowContentHeightsRef = useRef<number[]>([]);
  const lockedDefaultHeightRef = useRef<number>(estimateSize);
  const defaultHeightLockedRef = useRef<boolean>(false);
  const anchorRowRef = useRef<number>(0);
  const prevStartRowRef = useRef<number>(0);
  const lastObservedWidthRef = useRef<WeakMap<Element, number>>(new WeakMap());

  const initialVisibleRows = 4;
  const [windowRange, setWindowRange] = useState<{ startRow: number; endRow: number }>(() => ({
    startRow: 0,
    endRow: initialVisibleRows + Math.min(3, overscan),
  }));
  const windowRangeRef = useRef(windowRange);
  windowRangeRef.current = windowRange;

  useEffect(() => {
    rowContentHeightsRef.current = [];
    lockedDefaultHeightRef.current = estimateSize;
    defaultHeightLockedRef.current = false;
    layoutMeasuredRef.current = false;
  }, [estimateSize, gap]);

  const getRowStride = useCallback(
    (rowIdx: number, totalRows: number): number => {
      const contentH =
        rowContentHeightsRef.current[rowIdx] ?? lockedDefaultHeightRef.current ?? estimateSize;
      const trailingGap = rowIdx < totalRows - 1 ? computedGapRef.current : 0;
      return Math.max(24, contentH) + trailingGap;
    },
    [estimateSize]
  );

  const sumRowStrides = useCallback(
    (fromRow: number, toRowExclusive: number, totalRows: number): number => {
      let sum = 0;
      const end = Math.min(totalRows, Math.max(fromRow, toRowExclusive));
      for (let r = Math.max(0, fromRow); r < end; r++) {
        sum += getRowStride(r, totalRows);
      }
      return sum;
    },
    [getRowStride]
  );

  const measureMountedRows = useCallback((cols: number, startRow: number, totalRows: number) => {
    const gridEl = gridElRef.current;
    if (!gridEl || cols < 1) return false;
    const children = gridEl.children;
    if (!children || children.length === 0) return false;

    const heights = rowContentHeightsRef.current;
    let cardOffset = 0;
    let rowMaxH = 0;
    let currentRow = startRow;
    let measuredSum = 0;
    let measuredRows = 0;
    let anyChanged = false;

    const commitRow = (rIdx: number, hVal: number) => {
      if (rIdx >= 0 && rIdx < totalRows && hVal > 24) {
        const prev = heights[rIdx];
        if (prev === undefined || Math.abs(prev - hVal) >= 1) {
          heights[rIdx] = hVal;
          anyChanged = true;
        }
        measuredSum += hVal;
        measuredRows++;
      }
    };

    for (let i = 0; i < children.length; i++) {
      const el = children[i] as HTMLElement;
      if (!el || el.classList?.contains("col-span-full")) continue;

      const rIdx = startRow + Math.floor(cardOffset / cols);
      if (rIdx !== currentRow) {
        commitRow(currentRow, rowMaxH);
        currentRow = rIdx;
        rowMaxH = 0;
      }

      // Measure only the first column cell per row (CSS Grid stretches sibling cells in the same row to identical height)
      if (cardOffset % cols === 0) {
        let h = el.offsetHeight;
        if (h <= 0 && el.firstElementChild) {
          h = (el.firstElementChild as HTMLElement).offsetHeight;
        }
        if (h > rowMaxH) rowMaxH = h;
      }
      cardOffset++;
    }
    if (rowMaxH > 24) {
      commitRow(currentRow, rowMaxH);
    }

    // Lock the unmeasured fallback height once from the first measured batch so
    // unmeasured rows above `startRow` never oscillate `topPadding` mid-scroll.
    if (!defaultHeightLockedRef.current && measuredRows > 0) {
      lockedDefaultHeightRef.current = Math.round(measuredSum / measuredRows);
      defaultHeightLockedRef.current = true;
    }

    return anyChanged;
  }, []);

  const recompute = useCallback(
    (forceSnap = false) => {
      if (!isVirtualized) return;
      const containerEl = containerElRef.current;
      if (!containerEl || typeof window === "undefined") return;

      let cols = resolvedColumnsRef.current;
      if (!layoutMeasuredRef.current || forceSnap) {
        const metrics = detectGridLayoutMetrics(gridElRef.current, explicitColumns, gap);
        cols = metrics.cols;
        computedGapRef.current = metrics.rowGap;
        if (gridElRef.current) {
          layoutMeasuredRef.current = true;
        }
        if (cols !== resolvedColumnsRef.current) {
          resolvedColumnsRef.current = cols;
          rowContentHeightsRef.current = [];
          defaultHeightLockedRef.current = false;
          setResolvedColumns(cols);
        }
      }

      const totalRows = Math.max(1, Math.ceil(count / cols));
      const scrollTarget: HTMLElement | Window =
        scrollContainerRef?.current ||
        scrollTargetRef.current ||
        findNearestScrollableAncestor(containerEl);
      scrollTargetRef.current = scrollTarget;

      // Pure geometry read (NO `offsetHeight` child loops during 60-144Hz scroll frames!)
      const containerRect = containerEl.getBoundingClientRect();
      let viewportTop = 0;
      let viewportHeight = window.innerHeight || 900;

      if (scrollTarget !== window && scrollTarget instanceof HTMLElement) {
        const scrollRect = scrollTarget.getBoundingClientRect();
        viewportTop = scrollRect.top;
        viewportHeight = scrollTarget.clientHeight || scrollRect.height || viewportHeight;
      }

      const visibleStartPx = Math.max(0, viewportTop - containerRect.top);
      const visibleEndPx = Math.max(visibleStartPx + 1, viewportTop + viewportHeight - containerRect.top);

      let accPx = 0;
      let firstVisibleRow = 0;
      let foundFirst = false;
      let lastVisibleRow = totalRows - 1;

      for (let r = 0; r < totalRows; r++) {
        const rowStride = getRowStride(r, totalRows);
        const rowBottom = accPx + rowStride;
        if (!foundFirst && rowBottom > visibleStartPx) {
          firstVisibleRow = r;
          foundFirst = true;
        }
        if (foundFirst && accPx >= visibleEndPx) {
          lastVisibleRow = Math.max(firstVisibleRow, r - 1);
          break;
        }
        accPx = rowBottom;
      }
      if (!foundFirst) {
        firstVisibleRow = Math.max(0, totalRows - 1);
        lastVisibleRow = firstVisibleRow;
      }

      anchorRowRef.current = firstVisibleRow;

      const idealStartRow = Math.max(0, firstVisibleRow - overscan);
      const idealEndRow = Math.min(totalRows, lastVisibleRow + 1 + overscan);

      setWindowRange((prev) => {
        if (!forceSnap && overscan >= 2) {
          // 1-row hysteresis deadband: prevents boundary jitter while stepping at most 1-2 rows (4-8 cards) at a time
          const minTopGuard = 1;
          const topBufferOk =
            prev.startRow === 0
              ? firstVisibleRow <= overscan + 1
              : firstVisibleRow >= prev.startRow + minTopGuard &&
                firstVisibleRow <= prev.startRow + overscan + 1;
          const bottomBufferOk =
            prev.endRow >= totalRows
              ? lastVisibleRow >= totalRows - overscan - 2
              : lastVisibleRow + 1 <= prev.endRow - minTopGuard &&
                lastVisibleRow + 1 >= prev.endRow - overscan - 1;

          if (topBufferOk && bottomBufferOk) {
            return prev;
          }
        }

        if (prev.startRow === idealStartRow && prev.endRow === idealEndRow) {
          return prev;
        }
        return { startRow: idealStartRow, endRow: idealEndRow };
      });
    },
    [count, explicitColumns, gap, getRowStride, isVirtualized, overscan, scrollContainerRef]
  );

  // Measure newly mounted rows synchronously before paint and apply exact `scrollTop` anchor
  // compensation when upward scrolling mounts previously unmeasured variable-height rows above the viewport.
  useLayoutEffect(() => {
    if (!isVirtualized) return;
    const cols = Math.max(1, resolvedColumnsRef.current);
    const totalRows = Math.max(1, Math.ceil(count / cols));
    const clampedStart = Math.min(windowRange.startRow, Math.max(0, totalRows - 1));
    const prevStart = prevStartRowRef.current;
    prevStartRowRef.current = clampedStart;

    const anchorRow = Math.min(totalRows, Math.max(clampedStart, anchorRowRef.current));
    const wasScrollingUp = clampedStart < prevStart && anchorRow > clampedStart;
    const prefixBefore = wasScrollingUp ? sumRowStrides(0, anchorRow, totalRows) : 0;

    const changed = measureMountedRows(cols, clampedStart, totalRows);

    if (changed && wasScrollingUp) {
      const prefixAfter = sumRowStrides(0, anchorRow, totalRows);
      const deltaPx = Math.round(prefixAfter - prefixBefore);
      if (Math.abs(deltaPx) >= 1) {
        const st = scrollContainerRef?.current || scrollTargetRef.current;
        if (st && st !== window && st instanceof HTMLElement) {
          st.scrollTop += deltaPx;
        } else if (typeof window !== "undefined") {
          window.scrollBy(0, deltaPx);
        }
      }
    }
  }, [
    count,
    isVirtualized,
    measureMountedRows,
    resolvedColumns,
    scrollContainerRef,
    sumRowStrides,
    windowRange.endRow,
    windowRange.startRow,
  ]);

  useEffect(() => {
    if (!isVirtualized || typeof window === "undefined") return;
    const containerEl = containerNode || containerElRef.current;
    if (!containerEl) return;

    const scrollTarget: HTMLElement | Window =
      scrollContainerRef?.current || findNearestScrollableAncestor(containerEl);
    scrollTargetRef.current = scrollTarget;

    let rafId: number | null = null;
    const scheduleRecompute = (force = false) => {
      if (rafId !== null && !force) return;
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        recompute(force);
      });
    };

    recompute(true);

    const handleCardSizeChange = () => {
      layoutMeasuredRef.current = false;
      rowContentHeightsRef.current = [];
      defaultHeightLockedRef.current = false;
      scheduleRecompute(true);
    };

    const onScroll = () => scheduleRecompute(false);
    const onWindowResize = () => {
      layoutMeasuredRef.current = false;
      scheduleRecompute(true);
    };

    scrollTarget.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onWindowResize, { passive: true });
    window.addEventListener("sanctuary_card_size_changed", handleCardSizeChange);

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      const seedObservedWidth = (el: Element) => {
        const w = Math.round((el as HTMLElement).clientWidth || 0);
        if (w > 0) {
          lastObservedWidthRef.current.set(el, w);
        }
      };

      ro = new ResizeObserver((entries) => {
        let widthChanged = false;
        let scrollTargetResized = false;
        for (let i = 0; i < entries.length; i++) {
          const entry = entries[i];
          const target = entry.target;
          const nextWidth = Math.round(
            entry.contentRect?.width ?? (target as HTMLElement).clientWidth ?? 0
          );
          const prevWidth = lastObservedWidthRef.current.get(target);
          lastObservedWidthRef.current.set(target, nextWidth);
          if (prevWidth !== undefined && Math.abs(nextWidth - prevWidth) > 1) {
            widthChanged = true;
          }
          if (scrollTarget !== window && target === scrollTarget) {
            scrollTargetResized = true;
          }
        }
        if (widthChanged) {
          layoutMeasuredRef.current = false;
          rowContentHeightsRef.current = [];
          defaultHeightLockedRef.current = false;
          scheduleRecompute(true);
        } else if (scrollTargetResized) {
          scheduleRecompute(false);
        }
      });

      seedObservedWidth(containerEl);
      ro.observe(containerEl);
      const gEl = gridNode || gridElRef.current;
      if (gEl && gEl !== containerEl) {
        seedObservedWidth(gEl);
        ro.observe(gEl);
      }
      if (scrollTarget !== window && scrollTarget instanceof HTMLElement) {
        seedObservedWidth(scrollTarget);
        ro.observe(scrollTarget);
      }
    }

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      scrollTarget.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onWindowResize);
      window.removeEventListener("sanctuary_card_size_changed", handleCardSizeChange);
      if (ro) ro.disconnect();
    };
  }, [containerNode, gridNode, isVirtualized, recompute, scrollContainerRef]);

  useEffect(() => {
    if (isVirtualized) {
      recompute(true);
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
    Math.max(clampedStartRow + initialVisibleRows, windowRange.endRow)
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
  const topPadding = sumRowStrides(0, clampedStartRow, totalRows);
  const bottomPadding = sumRowStrides(clampedEndRow, totalRows, totalRows);

  return {
    containerRef,
    gridRef,
    startIndex,
    endIndex,
    topPadding: Math.round(topPadding),
    bottomPadding: Math.round(bottomPadding),
    isVirtualized: true,
    columns: cols,
  };
}

import { ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

interface HorizontalScrollTableProps {
  children: ReactNode;
  className?: string;
}

export function HorizontalScrollTable({
  children,
  className = '',
}: HorizontalScrollTableProps) {
  const tableContainerRef = useRef<HTMLDivElement>(null);
  const topTrackRef = useRef<HTMLDivElement>(null);
  const syncingRef = useRef<'main' | 'top' | null>(null);

  const [metrics, setMetrics] = useState({
    scrollWidth: 0,
    clientWidth: 0,
    scrollLeft: 0,
  });

  const measure = useCallback(() => {
    const el = tableContainerRef.current;
    if (!el) return;
    setMetrics((prev) => {
      const next = {
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
        scrollLeft: el.scrollLeft,
      };
      if (
        prev.scrollWidth === next.scrollWidth &&
        prev.clientWidth === next.clientWidth &&
        Math.abs(prev.scrollLeft - next.scrollLeft) < 1
      ) {
        return prev;
      }
      return next;
    });
  }, []);

  useEffect(() => {
    const el = tableContainerRef.current;
    if (!el) return;

    measure();

    const ro = new ResizeObserver(() => measure());
    ro.observe(el);
    if (el.firstElementChild) {
      ro.observe(el.firstElementChild);
    }

    const mo = new MutationObserver(() => measure());
    mo.observe(el, { childList: true, subtree: true, attributes: true });

    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      mo.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [measure]);

  const maxScroll = Math.max(0, metrics.scrollWidth - metrics.clientWidth);
  const hasOverflow = maxScroll > 2;
  const canScrollLeft = metrics.scrollLeft > 2;
  const canScrollRight = metrics.scrollLeft < maxScroll - 2;

  const handleMainScroll = () => {
    const main = tableContainerRef.current;
    if (!main) return;
    if (syncingRef.current === 'top') {
      syncingRef.current = null;
      return;
    }
    if (topTrackRef.current) {
      syncingRef.current = 'main';
      topTrackRef.current.scrollLeft = main.scrollLeft;
      window.requestAnimationFrame(() => {
        if (syncingRef.current === 'main') syncingRef.current = null;
      });
    }
    setMetrics((prev) =>
      Math.abs(prev.scrollLeft - main.scrollLeft) < 1
        ? prev
        : {
            scrollWidth: main.scrollWidth,
            clientWidth: main.clientWidth,
            scrollLeft: main.scrollLeft,
          }
    );
  };

  const handleTopScroll = () => {
    const top = topTrackRef.current;
    const main = tableContainerRef.current;
    if (!top || !main) return;
    if (syncingRef.current === 'main') {
      syncingRef.current = null;
      return;
    }
    syncingRef.current = 'top';
    main.scrollLeft = top.scrollLeft;
    setMetrics((prev) => ({ ...prev, scrollLeft: top.scrollLeft }));
    window.requestAnimationFrame(() => {
      if (syncingRef.current === 'top') syncingRef.current = null;
    });
  };

  const setHorizontalPosition = (nextLeft: number) => {
    const main = tableContainerRef.current;
    if (!main) return;
    const clamped = Math.max(0, Math.min(maxScroll, nextLeft));
    main.scrollLeft = clamped;
    if (topTrackRef.current) {
      topTrackRef.current.scrollLeft = clamped;
    }
    setMetrics((prev) => ({ ...prev, scrollLeft: clamped }));
  };

  const stepScroll = (delta: number) => {
    const main = tableContainerRef.current;
    if (!main) return;
    main.scrollBy({ left: delta, behavior: 'smooth' });
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!hasOverflow) return;
    if (e.shiftKey && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      const main = tableContainerRef.current;
      if (!main) return;
      e.preventDefault();
      main.scrollLeft += e.deltaY;
    }
  };

  return (
    <div className={`relative ${className}`}>
      {hasOverflow && (
        <div className="flex items-center gap-2 border-b border-slate-200 bg-slate-50/70 px-4 py-1.5 dark:border-slate-800 dark:bg-slate-900/40">
          <button
            type="button"
            onClick={() => stepScroll(-280)}
            disabled={!canScrollLeft}
            title="Scroll columns left"
            aria-label="Scroll columns left"
            className="rounded p-0.5 text-slate-500 transition-colors hover:bg-slate-200/70 hover:text-slate-900 disabled:opacity-30 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>

          <div
            ref={topTrackRef}
            onScroll={handleTopScroll}
            className="h-3 flex-1 overflow-x-auto overflow-y-hidden"
            aria-label="Top horizontal table scrollbar"
          >
            <div style={{ width: metrics.scrollWidth, height: 1 }} />
          </div>

          <button
            type="button"
            onClick={() => stepScroll(280)}
            disabled={!canScrollRight}
            title="Scroll columns right"
            aria-label="Scroll columns right"
            className="rounded p-0.5 text-slate-500 transition-colors hover:bg-slate-200/70 hover:text-slate-900 disabled:opacity-30 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <div
        ref={tableContainerRef}
        onScroll={handleMainScroll}
        onWheel={handleWheel}
        className="overflow-x-auto"
      >
        {children}
      </div>

      {hasOverflow && (
        <div className="pointer-events-none sticky bottom-3 z-20 flex justify-center px-4 pb-3 pt-2">
          <div className="pointer-events-auto flex w-full max-w-md items-center gap-2 rounded-lg border border-slate-300/90 bg-white/95 px-3 py-1.5 shadow-md backdrop-blur-sm dark:border-slate-700 dark:bg-slate-900/95">
            <button
              type="button"
              onClick={() => stepScroll(-320)}
              disabled={!canScrollLeft}
              title="Scroll columns left"
              aria-label="Scroll columns left"
              className="rounded p-1 text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:opacity-30 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>

            <input
              type="range"
              min={0}
              max={Math.max(1, Math.round(maxScroll))}
              value={Math.min(Math.round(maxScroll), Math.round(metrics.scrollLeft))}
              onChange={(e) => setHorizontalPosition(Number(e.target.value))}
              aria-label="Scroll columns horizontally"
              title="Drag to scroll columns sideways from anywhere in the list (or Shift + Mouse Wheel)"
              className="h-1.5 flex-1 cursor-pointer accent-blue-600"
            />

            <button
              type="button"
              onClick={() => stepScroll(320)}
              disabled={!canScrollRight}
              title="Scroll columns right"
              aria-label="Scroll columns right"
              className="rounded p-1 text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:opacity-30 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>

            <span className="hidden font-mono text-[10px] text-slate-400 sm:inline whitespace-nowrap">
              Shift+Scroll
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

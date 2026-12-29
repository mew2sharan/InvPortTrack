import { useEffect, useRef, useState } from 'react';
import type { DragEvent } from 'react';
import { ArrowDown, ArrowUp, Columns3, GripVertical, RotateCcw } from 'lucide-react';
import type { ColumnDef } from '../hooks/useColumnOrder';

interface ColumnOrderMenuProps {
  columns: readonly ColumnDef[];
  columnOrder: string[];
  isCustomized: boolean;
  onMoveColumn: (colId: string, delta: -1 | 1) => void;
  onReorderColumns: (sourceId: string, targetId: string) => void;
  onReset: () => void;
}

export function ColumnOrderMenu({
  columns,
  columnOrder,
  isCustomized,
  onMoveColumn,
  onReorderColumns,
  onReset,
}: ColumnOrderMenuProps) {
  const [open, setOpen] = useState(false);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  const labelMap = new Map(columns.map((c) => [c.id, c.label]));

  const handleDragStart = (e: DragEvent<HTMLDivElement>, colId: string) => {
    setDraggingId(colId);
    e.dataTransfer.effectAllowed = 'move';
    try {
      e.dataTransfer.setData('text/plain', colId);
    } catch {
      // ignore
    }
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>, colId: string) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (overId !== colId) setOverId(colId);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>, targetId: string) => {
    e.preventDefault();
    const src = draggingId || e.dataTransfer.getData('text/plain');
    if (src && src !== targetId) {
      onReorderColumns(src, targetId);
    }
    setDraggingId(null);
    setOverId(null);
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        title="Rearrange table columns (or drag column headers directly)"
        className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
          open || isCustomized
            ? 'border-blue-600 bg-blue-50/70 text-blue-700 dark:border-blue-500 dark:bg-blue-950/30 dark:text-blue-300'
            : 'border-slate-300 bg-white text-slate-700 hover:border-blue-600 hover:text-blue-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-blue-400 dark:hover:text-blue-400'
        }`}
      >
        <Columns3 className="h-3.5 w-3.5" />
        Columns
        {isCustomized && (
          <span className="h-1.5 w-1.5 rounded-full bg-blue-600 dark:bg-blue-400" />
        )}
      </button>

      {open && (
        <div className="absolute right-0 z-40 mt-1.5 w-64 overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xl dark:border-slate-700 dark:bg-slate-900">
          <div className="flex items-center justify-between border-b border-slate-200 px-3 py-2.5 dark:border-slate-800">
            <div>
              <div className="text-xs font-semibold text-slate-900 dark:text-white">
                Column Order
              </div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400">
                Drag items or table headers
              </div>
            </div>
            {isCustomized && (
              <button
                type="button"
                onClick={onReset}
                className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-blue-600 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/40"
              >
                <RotateCcw className="h-3 w-3" />
                Reset
              </button>
            )}
          </div>

          <div className="max-h-80 divide-y divide-slate-100 overflow-y-auto p-1.5 dark:divide-slate-800/80">
            {columnOrder.map((colId, idx) => {
              const label = labelMap.get(colId) || colId;
              const isDragging = draggingId === colId;
              const isOver = overId === colId && draggingId !== colId;
              return (
                <div
                  key={colId}
                  draggable
                  onDragStart={(e) => handleDragStart(e, colId)}
                  onDragOver={(e) => handleDragOver(e, colId)}
                  onDrop={(e) => handleDrop(e, colId)}
                  onDragEnd={() => {
                    setDraggingId(null);
                    setOverId(null);
                  }}
                  className={`flex items-center justify-between gap-2 rounded px-2 py-1.5 text-xs transition-colors cursor-grab active:cursor-grabbing ${
                    isDragging
                      ? 'opacity-40 bg-slate-100 dark:bg-slate-800'
                      : isOver
                        ? 'bg-blue-50 ring-1 ring-blue-500 dark:bg-blue-950/40'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <GripVertical className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                    <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                      {label}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => onMoveColumn(colId, -1)}
                      aria-label={`Move ${label} left`}
                      title="Move earlier"
                      className="rounded p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 disabled:opacity-25 dark:hover:bg-slate-700 dark:hover:text-slate-200"
                    >
                      <ArrowUp className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === columnOrder.length - 1}
                      onClick={() => onMoveColumn(colId, 1)}
                      aria-label={`Move ${label} right`}
                      title="Move later"
                      className="rounded p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 disabled:opacity-25 dark:hover:bg-slate-700 dark:hover:text-slate-200"
                    >
                      <ArrowDown className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

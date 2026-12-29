import { useCallback, useEffect, useState } from 'react';
import type { DragEvent } from 'react';

export interface ColumnDef {
  id: string;
  label: string;
  align?: 'left' | 'right';
}

function reconcileOrder(saved: unknown, defaults: readonly string[]): string[] {
  if (!Array.isArray(saved)) return [...defaults];
  const validSet = new Set(defaults);
  const seen = new Set<string>();
  const result: string[] = [];

  for (const item of saved) {
    if (typeof item === 'string' && validSet.has(item) && !seen.has(item)) {
      seen.add(item);
      result.push(item);
    }
  }

  for (const id of defaults) {
    if (!seen.has(id)) {
      seen.add(id);
      const defaultIdx = defaults.indexOf(id);
      const prevDefaultId = defaultIdx > 0 ? defaults[defaultIdx - 1] : null;
      const prevPos = prevDefaultId ? result.indexOf(prevDefaultId) : -1;
      if (prevPos !== -1) {
        result.splice(prevPos + 1, 0, id);
      } else {
        const actionsIdx = result.indexOf('actions');
        if (actionsIdx !== -1 && id !== 'actions') {
          result.splice(actionsIdx, 0, id);
        } else {
          result.push(id);
        }
      }
    }
  }

  return result;
}

export function useColumnOrder(storageKey: string, defaultOrder: readonly string[]) {
  const [columnOrder, setColumnOrder] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        return reconcileOrder(JSON.parse(raw), defaultOrder);
      }
    } catch {
      // ignore localStorage read errors
    }
    return [...defaultOrder];
  });

  const [draggedColId, setDraggedColId] = useState<string | null>(null);
  const [dragOverColId, setDragOverColId] = useState<string | null>(null);

  useEffect(() => {
    setColumnOrder((prev) => reconcileOrder(prev, defaultOrder));
  }, [defaultOrder]);

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(columnOrder));
    } catch {
      // ignore localStorage write errors
    }
  }, [storageKey, columnOrder]);

  const reorderColumns = useCallback((sourceId: string, targetId: string) => {
    if (!sourceId || !targetId || sourceId === targetId) return;
    setColumnOrder((prev) => {
      const fromIdx = prev.indexOf(sourceId);
      const toIdx = prev.indexOf(targetId);
      if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return prev;
      const next = [...prev];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      return next;
    });
  }, []);

  const moveColumn = useCallback((colId: string, delta: -1 | 1) => {
    setColumnOrder((prev) => {
      const idx = prev.indexOf(colId);
      if (idx === -1) return prev;
      const targetIdx = idx + delta;
      if (targetIdx < 0 || targetIdx >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(idx, 1);
      next.splice(targetIdx, 0, moved);
      return next;
    });
  }, []);

  const resetColumnOrder = useCallback(() => {
    setColumnOrder([...defaultOrder]);
  }, [defaultOrder]);

  const isCustomized =
    columnOrder.length !== defaultOrder.length ||
    columnOrder.some((id, idx) => id !== defaultOrder[idx]);

  const getHeaderDragProps = (colId: string) => ({
    draggable: true,
    onDragStart: (e: DragEvent<HTMLTableCellElement>) => {
      setDraggedColId(colId);
      e.dataTransfer.effectAllowed = 'move';
      try {
        e.dataTransfer.setData('text/plain', colId);
      } catch {
        // ignore synthetic event restriction
      }
    },
    onDragOver: (e: DragEvent<HTMLTableCellElement>) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      if (dragOverColId !== colId) {
        setDragOverColId(colId);
      }
    },
    onDragLeave: () => {
      if (dragOverColId === colId) {
        setDragOverColId(null);
      }
    },
    onDrop: (e: DragEvent<HTMLTableCellElement>) => {
      e.preventDefault();
      const sourceId = draggedColId || e.dataTransfer.getData('text/plain');
      if (sourceId && sourceId !== colId) {
        reorderColumns(sourceId, colId);
      }
      setDraggedColId(null);
      setDragOverColId(null);
    },
    onDragEnd: () => {
      setDraggedColId(null);
      setDragOverColId(null);
    },
  });

  return {
    columnOrder,
    draggedColId,
    dragOverColId,
    isCustomized,
    reorderColumns,
    moveColumn,
    resetColumnOrder,
    getHeaderDragProps,
  };
}

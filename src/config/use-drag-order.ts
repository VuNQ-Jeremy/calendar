import React from 'react';

/**
 * Drag-to-reorder state for one list: previews the order while dragging, hands the final id order to
 * `onCommit`, and falls back to the server's order once the save settles.
 */
export function useDragOrder<T extends { id: string }>(
  rows: T[],
  saving: boolean,
  onCommit: (ids: string[]) => void,
) {
  const [dragId, setDragId] = React.useState<string | null>(null);
  const [localOrder, setLocalOrder] = React.useState<string[] | null>(null);
  const pending = React.useRef(false);

  const ordered = React.useMemo(() => {
    if (!localOrder) return rows;
    const byId = new Map(rows.map((r) => [r.id, r]));
    const out = localOrder.flatMap((id) => byId.get(id) ?? []);
    for (const r of rows) if (!localOrder.includes(r.id)) out.push(r);
    return out;
  }, [rows, localOrder]);

  React.useEffect(() => {
    if (!saving && pending.current) {
      pending.current = false;
      setLocalOrder(null);
    }
  }, [saving]);

  const previewMove = (srcId: string, overId: string) =>
    setLocalOrder((prev) => {
      const cur = prev ?? rows.map((r) => r.id);
      const from = cur.indexOf(srcId);
      const to = cur.indexOf(overId);
      if (from < 0 || to < 0 || from === to) return prev;
      const next = cur.slice();
      next.splice(from, 1);
      next.splice(to, 0, srcId);
      return next;
    });

  const commit = () => {
    setDragId(null);
    if (!localOrder) return;
    if (localOrder.join('|') === rows.map((r) => r.id).join('|')) {
      setLocalOrder(null);
      return;
    }
    onCommit(localOrder);
    pending.current = true;
  };

  /** Spread onto each row element. */
  const rowProps = (id: string) => ({
    className: 'lrow' + (dragId === id ? ' is-dragging' : ''),
    draggable: true,
    onDragStart: (e: React.DragEvent) => {
      setDragId(id);
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', id);
    },
    onDragOver: (e: React.DragEvent) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      if (dragId && dragId !== id) previewMove(dragId, id);
    },
    onDrop: (e: React.DragEvent) => e.preventDefault(),
    onDragEnd: commit,
  });

  return { ordered, rowProps };
}

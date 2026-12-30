/**
 * The order of a class's students on the whole-class score sheet: keeping it, and dragging a row to
 * change it.
 */
import React from 'react';
import { useFetcher } from 'react-router';

/**
 * Each class's saved order, with the moves the server has not confirmed yet on top.
 *
 * Mounted by the screen, like the typed scores, so a move is still saved after the teacher switches
 * tab. One save runs at a time: two at once could land in the wrong order and keep the older one.
 */
export function useStudentOrder(saved: { classId: string; studentIds: string[] }[]) {
  const fetcher = useFetcher<{ ok?: boolean }>();
  const [moved, setMoved] = React.useState<Record<string, string[]>>({});
  const [failed, setFailed] = React.useState(false);
  // `reply` is the fetcher's data from before this save, so the last answer is not read as this one's.
  const [sent, setSent] = React.useState<{
    classId: string;
    ids: string[];
    reply: unknown;
  } | null>(null);

  // Settled once the fetcher is idle, i.e. after the reload, so the old order never flashes back. A
  // failed save drops the move too: the list goes back to what is stored.
  React.useEffect(() => {
    if (!sent || fetcher.state !== 'idle' || fetcher.data === sent.reply) return;
    setSent(null);
    setFailed(!fetcher.data?.ok);
    setMoved((all) => {
      if (all[sent.classId] !== sent.ids) return all; // moved again meanwhile: that one is next
      const next = { ...all };
      delete next[sent.classId];
      return next;
    });
  }, [sent, fetcher.state, fetcher.data]);

  React.useEffect(() => {
    const next = Object.entries(moved)[0];
    if (sent || !next) return;
    const [classId, ids] = next;
    setSent({ classId, ids, reply: fetcher.data });
    void fetcher.submit(
      { intent: 'set-score-order', payload: JSON.stringify({ classId, studentIds: ids }) },
      { action: '/assessments', method: 'post' },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the fetcher is only read here
  }, [moved, sent]);

  return {
    failed,
    of: (classId: string): string[] =>
      moved[classId] ?? saved.find((o) => o.classId === classId)?.studentIds ?? [],
    save(classId: string, ids: string[]) {
      setFailed(false);
      setMoved((all) => ({ ...all, [classId]: ids }));
    },
  };
}

/** How close to the edge of the list, in pixels, a drag starts scrolling it. */
const EDGE = 48;

/** What scrolls the rows: the sheet itself, or the page on a narrow screen. */
function scrollerOf(el: HTMLElement): HTMLElement {
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (p.scrollHeight > p.clientHeight && /auto|scroll/.test(getComputedStyle(p).overflowY))
      return p;
  }
  return document.documentElement;
}

/**
 * Dragging a table row by its grip, with a mouse, pen or finger.
 *
 * The rows stay put until the drop and a line shows where the row will land. Moving them during the
 * drag would take the grip out of the page for a moment, and the drag with it.
 */
export function useRowDrag(
  tableRef: React.RefObject<HTMLTableElement | null>,
  ids: string[],
  onDrop: (id: string, overId: string) => void,
) {
  /** `gap` is the space between rows it would land in: 0 is above the first. */
  const [drag, setDrag] = React.useState<{ id: string; gap: number } | null>(null);
  const pointerY = React.useRef(0);
  const dragId = drag?.id;

  const track = () => {
    const rows = [...(tableRef.current?.tBodies[0]?.rows ?? [])];
    const gap = rows.filter((row) => {
      const box = row.getBoundingClientRect();
      return pointerY.current > box.top + box.height / 2;
    }).length;
    setDrag((d) => (d && d.gap !== gap ? { ...d, gap } : d));
  };

  // Held near an edge, the list keeps scrolling although the pointer is still.
  React.useEffect(() => {
    if (!dragId || !tableRef.current) return;
    const scroller = scrollerOf(tableRef.current);
    const timer = setInterval(() => {
      const box = scroller.getBoundingClientRect();
      const top = Math.max(box.top, 0) + EDGE;
      const bottom = Math.min(box.bottom, window.innerHeight) - EDGE;
      const y = pointerY.current;
      const past = y < top ? y - top : y > bottom ? y - bottom : 0;
      if (!past) return;
      scroller.scrollTop += Math.max(-EDGE, Math.min(EDGE, past)) / 4;
      track();
    }, 16);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrag(null);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      clearInterval(timer);
      window.removeEventListener('keydown', onKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `track` only reads refs
  }, [dragId]);

  const from = drag ? ids.indexOf(drag.id) : -1;
  const moves = drag !== null && from >= 0 && drag.gap !== from && drag.gap !== from + 1;

  return {
    rowClass(i: number) {
      if (!drag) return undefined;
      if (i === from) return 'is-dragging';
      if (!moves) return undefined;
      if (i === drag.gap) return 'is-drop-above';
      return i === ids.length - 1 && drag.gap === ids.length ? 'is-drop-below' : undefined;
    },
    gripProps: (id: string) => ({
      onPointerDown(e: React.PointerEvent<HTMLElement>) {
        if (e.button !== 0 || !e.isPrimary) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        pointerY.current = e.clientY;
        setDrag({ id, gap: ids.indexOf(id) });
      },
      onPointerMove(e: React.PointerEvent<HTMLElement>) {
        if (dragId !== id) return;
        pointerY.current = e.clientY;
        track();
      },
      onPointerUp() {
        if (dragId !== id) return;
        setDrag(null);
        if (moves) onDrop(id, ids[drag.gap > from ? drag.gap - 1 : drag.gap]!);
      },
      onPointerCancel: () => setDrag(null),
    }),
  };
}

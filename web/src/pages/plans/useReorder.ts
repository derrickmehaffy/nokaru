/**
 * Drag to reorder a list with a pointer (mouse, pen or touch) by a handle. The keyboard way is the
 * row's own Move up and Move down buttons; the handle itself is pointer-only and hidden from
 * assistive tech. Items are the list's children marked `data-reorder-item`.
 */
import { useRef, useState, type CSSProperties, type PointerEvent } from 'react';

interface DragState {
  from: number;
  over: number;
  dy: number;
  shift: number;
}

export function useReorder(onMove: (from: number, to: number) => void) {
  const listRef = useRef<HTMLOListElement>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const live = useRef<{ from: number; startY: number; mids: number[]; shift: number; over: number } | null>(null);

  const end = (commit: boolean) => {
    const s = live.current;
    live.current = null;
    setDrag(null);
    if (commit && s && s.over !== s.from) onMove(s.from, s.over);
  };

  const handleProps = (index: number) => ({
    'aria-hidden': true as const,
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (e.button !== 0 || !listRef.current) return;
      const items = [...listRef.current.querySelectorAll<HTMLElement>(':scope > [data-reorder-item]')];
      const rects = items.map((el) => el.getBoundingClientRect());
      if (!rects[index]) return;
      const gap = rects.length > 1 ? Math.max(0, rects[1].top - rects[0].bottom) : 0;
      const shift = rects[index].height + gap;
      live.current = { from: index, startY: e.clientY, mids: rects.map((r) => r.top + r.height / 2), shift, over: index };
      e.currentTarget.setPointerCapture(e.pointerId);
      e.preventDefault();
      setDrag({ from: index, over: index, dy: 0, shift });
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      const s = live.current;
      if (!s) return;
      const dy = e.clientY - s.startY;
      const centre = s.mids[s.from] + dy;
      const over = s.mids.filter((m, i) => i !== s.from && m < centre).length;
      s.over = over;
      setDrag({ from: s.from, over, dy, shift: s.shift });
    },
    onPointerUp: () => end(true),
    onPointerCancel: () => end(false),
    onLostPointerCapture: () => live.current && end(true),
  });

  const itemStyle = (i: number): CSSProperties | undefined => {
    if (!drag) return undefined;
    const { from, over, dy, shift } = drag;
    if (i === from) return { transform: `translateY(${dy}px)`, zIndex: 2, position: 'relative', transition: 'none' };
    if (from < over && i > from && i <= over) return { transform: `translateY(${-shift}px)` };
    if (from > over && i >= over && i < from) return { transform: `translateY(${shift}px)` };
    return { transform: 'translateY(0)' };
  };

  return { listRef, handleProps, itemStyle, dragging: drag?.from ?? null };
}

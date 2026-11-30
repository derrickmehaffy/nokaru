/**
 * Keeping a row in view above whatever covers the bottom of a scroll window (task GD5, shared in
 * SEC-060b). Everything is in the scroll content's coordinates, from onLayout: the row's y and
 * height, the list's offset and the height of its window. `cover` is what sits over the bottom of
 * that window (a dock, a footer, the keyboard).
 */
export interface Box {
  y: number;
  height: number;
}

export interface Viewport {
  /** The list's scroll offset. */
  offset: number;
  /** The height of the list's window. */
  height: number;
  /** How much of the window's bottom is covered. */
  cover: number;
}

/**
 * How far to scroll down so a row at content y `top` ends `gap` above the cover: 0 when it's
 * already clear. Never so far that the row's own top goes past the top of the window.
 */
export function revealBy(top: number, height: number, view: Viewport, gap = 0): number {
  const limit = view.offset + view.height - view.cover - gap;
  const overlap = top + height - limit;
  if (overlap <= 0) return 0;
  return Math.max(0, Math.min(Math.ceil(overlap), Math.floor(top - view.offset)));
}

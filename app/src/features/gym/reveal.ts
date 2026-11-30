/**
 * Keeping a row of the open card in view (task GD5): the next set when a rest starts, and the
 * weight field when the keyboard opens. Everything is in the scroll content's coordinates, from
 * onLayout: the card's y in the list, the row's y and height in the card, the list's offset and
 * the height of its window. `cover` is what sits over the bottom of that window (the rest dock, the
 * pane's footer, the keyboard).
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

/** The next set to do in a card after set `ticked`: the first undone one after it, else before it. */
export function nextUndoneSet(sets: readonly { done: boolean }[], ticked: number): number | null {
  for (let i = ticked + 1; i < sets.length; i++) if (!sets[i].done) return i;
  for (let i = 0; i < ticked; i++) if (!sets[i].done) return i;
  return null;
}

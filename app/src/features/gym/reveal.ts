/**
 * Keeping a row of the open card in view (task GD5): the next set when a rest starts, and the
 * weight field when the keyboard opens. `revealBy` is shared with the auth and security screens
 * (SEC-060b) and lives in ui/reveal.ts.
 */
import type { Viewport } from '@/ui/reveal';
export { revealBy, type Box, type Viewport } from '@/ui/reveal';

/** The next set to do in a card after set `ticked`: the first undone one after it, else before it. */
export function nextUndoneSet(sets: readonly { done: boolean }[], ticked: number): number | null {
  for (let i = ticked + 1; i < sets.length; i++) if (!sets[i].done) return i;
  for (let i = 0; i < ticked; i++) if (!sets[i].done) return i;
  return null;
}

/**
 * Where to scroll so a newly current card's top is in view (task QW, after Start now, Busy or Do
 * later): null when its head (`head` dp from its top) already shows between the top of the window
 * and the cover; else the offset that puts its top `gap` under the window's top.
 */
export function cardTopTarget(top: number, view: Viewport, head: number, gap = 0): number | null {
  const visibleTop = view.offset;
  const visibleBottom = view.offset + view.height - view.cover;
  if (top >= visibleTop && top + head <= visibleBottom) return null;
  return Math.max(0, Math.floor(top - gap));
}

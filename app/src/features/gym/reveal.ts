/**
 * Keeping a row of the open card in view (task GD5): the next set when a rest starts, and the
 * weight field when the keyboard opens. `revealBy` is shared with the auth and security screens
 * (SEC-060b) and lives in ui/reveal.ts.
 */
export { revealBy, type Box, type Viewport } from '@/ui/reveal';

/** The next set to do in a card after set `ticked`: the first undone one after it, else before it. */
export function nextUndoneSet(sets: readonly { done: boolean }[], ticked: number): number | null {
  for (let i = ticked + 1; i < sets.length; i++) if (!sets[i].done) return i;
  for (let i = 0; i < ticked; i++) if (!sets[i].done) return i;
  return null;
}

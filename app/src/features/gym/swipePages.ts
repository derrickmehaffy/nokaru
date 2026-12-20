/**
 * The swipe layout's pages (workoutLayout.ts, owner-approved design 2026-12-16): one page a lift,
 * in the day's order (Do later moves a page as it moves the row), then the added lifts in the
 * order added, then Wrap up. Each page's state is what its progress-strip segment shows. Pure:
 * the same draft helpers as the list, so both layouts count sets alike.
 */
import {
  addedRequired,
  leftOutOfRepeat,
  liveAdded,
  possibleSlots,
  requiredSetLeft,
  requiredWorkingLeft,
  slotName,
  slotOrder,
  type DraftSet,
  type GymDraft,
} from './draft';
import { liftInfo, type SlotId } from './library';

export type PageKey = { kind: 'slot'; slot: SlotId } | { kind: 'added'; id: string } | { kind: 'wrap' };

/** done: every required working set ticked; partly: some ticked; skipped: skipped or not possible here; todo: none ticked. */
export type PageState = 'done' | 'partly' | 'skipped' | 'todo' | 'wrap';

export interface SwipePage {
  key: PageKey;
  name: string;
  state: PageState;
}

const begun = (sets: readonly DraftSet[]) => sets.some((s) => !s.warmup && s.done);

export function swipePages(d: GymDraft, wrapName: string): SwipePage[] {
  const open = possibleSlots(d);
  const slots: SwipePage[] = slotOrder(d)
    .filter((s) => !leftOutOfRepeat(d, s))
    .map((slot) => {
      const sets = d.exercises[slot].sets;
      const state: PageState = !open.includes(slot)
        ? 'skipped'
        : !requiredSetLeft(d, slot)
          ? 'done'
          : begun(sets)
            ? 'partly'
            : 'todo';
      return { key: { kind: 'slot', slot }, name: slotName(d, slot), state };
    });
  const added: SwipePage[] = liveAdded(d).map((a) => ({
    key: { kind: 'added', id: a.id },
    name: liftInfo(a.id)?.name ?? a.id,
    state: !requiredWorkingLeft(a.sets, addedRequired(d, a.id)) ? 'done' : begun(a.sets) ? 'partly' : 'todo',
  }));
  return [...slots, ...added, { key: { kind: 'wrap' }, name: wrapName, state: 'wrap' }];
}

/** How far (dp) a horizontal swipe must go to turn the page. */
export const SWIPE_DX = 60;

/** A move is a swipe (not the page's scroll) once it's 24 dp sideways and at least twice as wide as tall. */
export function isSwipe(dx: number, dy: number): boolean {
  return Math.abs(dx) > 24 && Math.abs(dx) > 2 * Math.abs(dy);
}

/** Where a finished swipe goes: left (dx < 0) the next page, right the previous one, short neither. */
export function swipeStep(dx: number): 1 | -1 | 0 {
  return dx <= -SWIPE_DX ? 1 : dx >= SWIPE_DX ? -1 : 0;
}

export function samePage(a: PageKey, b: PageKey): boolean {
  if (a.kind === 'slot') return b.kind === 'slot' && a.slot === b.slot;
  if (a.kind === 'added') return b.kind === 'added' && a.id === b.id;
  return b.kind === 'wrap';
}

/** Where `key` is among `pages`; a page that's gone (a lift removed) counts as Wrap up. */
export function pageIndex(pages: readonly SwipePage[], key: PageKey): number {
  const i = pages.findIndex((p) => samePage(p.key, key));
  return i >= 0 ? i : pages.length - 1;
}

/**
 * Where a done page's Next goes: the first page after it with a set left (todo or partly), then
 * any before it, else Wrap up.
 */
export function nextPageAfter(pages: readonly SwipePage[], i: number): SwipePage {
  const left = (p: SwipePage) => p.state === 'todo' || p.state === 'partly';
  return pages.slice(i + 1).find(left) ?? pages.slice(0, i).find(left) ?? pages[pages.length - 1];
}

/**
 * The newest set a voice command ticked (byVoice), for the "Claude logged … · Go to it" line: its
 * lift's page, name and set number, and when. Null when voice has ticked none.
 */
export function lastVoiceSet(d: GymDraft): { key: PageKey; name: string; setIndex: number; warmup: boolean; at: number } | null {
  let best: { key: PageKey; name: string; setIndex: number; warmup: boolean; at: number } | null = null;
  const look = (key: PageKey, name: () => string, sets: readonly DraftSet[]) => {
    for (const s of sets) {
      if (!s.byVoice || !s.done || !Number.isFinite(s.doneAt)) continue;
      if (!best || s.doneAt! > best.at) best = { key, name: name(), setIndex: s.setIndex, warmup: s.warmup, at: s.doneAt! };
    }
  };
  for (const slot of slotOrder(d)) look({ kind: 'slot', slot }, () => slotName(d, slot), d.exercises[slot].sets);
  for (const a of liveAdded(d)) look({ kind: 'added', id: a.id }, () => liftInfo(a.id)?.name ?? a.id, a.sets);
  return best;
}

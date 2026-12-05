/**
 * Gym density A: the open exercise is derived from the draft (currentSlot), never stored.
 */
import { SLOTS } from '@nokaru/shared';

import { createDraft, currentSlot, doLater, nextSlotAfter, slotName, type GymDraft } from '../draft';
import type { SlotId } from '../library';
import { skipForSession, swapOptions, swapTo } from '../swap';

const NO_LAST_USED = Object.fromEntries(SLOTS.map((s) => [s, null])) as Record<SlotId, string | null>;
const T = Date.parse('2026-11-29T18:00:00.000Z');

const draft = (sequenceNo = 1): GymDraft =>
  createDraft({ clientId: 'c0000000-0000-4000-8000-000000000001', sequenceNo, localDate: '2026-11-29', now: T, gym: null, lastUsed: NO_LAST_USED, last: {} });

/** Ticks the sets of `slot` (all of them, or the first `n`). */
const tick = (d: GymDraft, slot: SlotId, n?: number): GymDraft => ({
  ...d,
  exercises: {
    ...d.exercises,
    [slot]: { ...d.exercises[slot], sets: d.exercises[slot].sets.map((s, i) => (n === undefined || i < n ? { ...s, done: true } : s)) },
  },
});

describe('currentSlot', () => {
  it('is the first slot in the day with a set left', () => {
    expect(currentSlot(draft())).toBe('leg-press');
    // Its warm-up ticked: the working set left keeps it current.
    expect(currentSlot(tick(draft(), 'leg-press', 1))).toBe('leg-press');
    // The working set ticked and the warm-up not: warm-ups never hold a lift (QA 2's audit).
    const leg = draft().exercises['leg-press'];
    const workingOnly = { ...draft(), exercises: { ...draft().exercises, 'leg-press': { ...leg, sets: leg.sets.map((s) => (s.warmup ? s : { ...s, done: true })) } } };
    expect(currentSlot(workingOnly)).toBe('chest-press');
    expect(currentSlot(tick(draft(), 'leg-press'))).toBe('chest-press');
  });

  it('follows Do later: the moved slot is no longer current', () => {
    const d = doLater(draft(), 'leg-press');
    expect(currentSlot(d)).toBe('chest-press');
    // Once everything before it is done, the moved slot comes back.
    let all = d;
    for (const s of ['chest-press', 'seated-row', 'lat-pulldown', 'seated-leg-curl', 'shoulder-press'] as SlotId[]) all = tick(all, s);
    expect(currentSlot(all)).toBe('leg-press');
  });

  it('passes over a slot skipped for this session', () => {
    expect(currentSlot(skipForSession(draft(), 'leg-press'))).toBe('chest-press');
  });

  it('is null when every required set is done; an optional set never keeps a slot current', () => {
    let d = draft();
    for (const s of SLOTS as readonly SlotId[]) d = tick(d, s);
    expect(currentSlot(d)).toBeNull();
    // A "+ 2nd set" added and not ticked: still nothing required left.
    const leg = d.exercises['leg-press'];
    const withOptional = {
      ...d,
      exercises: { ...d.exercises, 'leg-press': { ...leg, sets: [...leg.sets, { setIndex: 2, warmup: false, reps: 10, done: false }] } },
    };
    expect(currentSlot(withOptional)).toBeNull();
  });

  it('a swap of the next slot during the rest: that slot is still the one after the rest', () => {
    // The last leg-press set started a rest whose "Next" is the chest press.
    const d = tick(draft(), 'leg-press');
    expect(nextSlotAfter(d, 'leg-press', 0)).toBe('chest-press');
    const other = swapOptions(d, 'chest-press').find((x) => x.id !== 'chest-press')!;
    const swapped = swapTo(d, 'chest-press', other.id);
    expect(currentSlot(swapped)).toBe('chest-press');
    expect(slotName(swapped, currentSlot(swapped)!)).toBe(other.name);
    expect(nextSlotAfter(swapped, 'leg-press', 0)).toBe(currentSlot(swapped));
  });
});

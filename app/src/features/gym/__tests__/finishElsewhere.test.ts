/**
 * #992: finish a lift on another machine. After a done set, "Do the rest on…" moves the remaining
 * sets to another lift; the done sets stay saved as what they were, with their weight. Synthetic data.
 */
import { PRESETS, SLOTS } from '@nokaru/shared';

import type { LastWeight } from '../data';
import { addWorkingSet, createDraft, slotVariants, toggleSetDone, toSessionInput, variantOfSet, withCarriedVariant, type GymDraft } from '../draft';
import type { SlotId } from '../library';
import { catalogueSwapsFor, finishOn, restOptions, swapOptions, swapTo } from '../swap';

const UUID = '00000000-0000-4000-8000-000000000001';
const T = Date.parse('2026-11-29T18:00:00.000Z');
const NO_LAST_USED = Object.fromEntries(SLOTS.map((s) => [s, null])) as Record<SlotId, string | null>;
const gymRow = (equipment: object) =>
  ({ clientId: 'g1', documentId: null, name: 'Hotel', equipment }) as unknown as Parameters<typeof createDraft>[0]['gym'];
const draft = (equipment: object = PRESETS.hotel): GymDraft =>
  createDraft({ clientId: UUID, sequenceNo: 4, localDate: '2026-11-29', now: T, gym: gymRow(equipment), lastUsed: NO_LAST_USED, last: {} });
const last = (weight: number): LastWeight => ({ weight, unit: 'lb', reps: [10], sequenceNo: 1, sets: [], previousTop: null });

/** Chest press done as the dumbbell bench at 40 lb, its first working set ticked. */
const logged = (): GymDraft => {
  const d = swapTo(draft(), 'chest-press', 'db-bench');
  const e = d.exercises['chest-press'];
  const first = e.sets.findIndex((s) => !s.warmup);
  return { ...d, exercises: { ...d.exercises, 'chest-press': { ...e, weightText: '40', sets: e.sets.map((x, i) => (i === first ? { ...x, done: true, doneAt: T } : x)) } } };
};

describe('the options', () => {
  it('before any done set: none (the ordinary swap applies); after one: the slot\'s other lifts, never the current one', () => {
    expect(restOptions(draft(), 'chest-press')).toEqual([]);
    expect(catalogueSwapsFor(draft(), 'chest-press', undefined, { rest: true })).toEqual([]);
    const d = logged();
    const ids = restOptions(d, 'chest-press').map((o) => o.id);
    expect(ids.length).toBeGreaterThan(0);
    expect(ids).not.toContain('db-bench');
    // The ordinary swap still offers nothing once a set is done
    expect(swapOptions(d, 'chest-press')).toEqual([]);
    expect(catalogueSwapsFor(d, 'chest-press')).toEqual([]);
  });
});

describe('finishOn', () => {
  it('the done set stays the dumbbell bench at 40 lb; the rest follow the new lift and its own weight', () => {
    const d = logged();
    const to = restOptions(d, 'chest-press')[0]!.id;
    const next = finishOn(d, 'chest-press', to, true, { [to]: last(25) });
    const x = next.exercises['chest-press'];
    expect(x).toMatchObject({ exercise: to, status: 'swap', weightText: '25' });
    const working = x.sets.filter((s) => !s.warmup);
    expect(working[0]).toMatchObject({ done: true, variant: 'db-bench', weight: 40 });
    expect(working.slice(1).every((s) => s.variant === to && s.weight === undefined && !s.done)).toBe(true);
    // Each set to do is done as the new lift (not the last done set's, the old one)
    const firstLeft = x.sets.findIndex((s) => !s.warmup && !s.done);
    expect(variantOfSet(x, firstLeft)).toBe(to);
    // Busy right now: the machine that got taken is busy
    expect(next.busy).toContain('db-bench');
    // The "Done as" chips offer the new lift
    expect(slotVariants(next, 'chest-press')).toContain(to);
    // Saved: each set as the lift it was done as
    const saved = toSessionInput(next, T).sets.filter((s) => s.exerciseId === 'chest-press' && !s.warmup);
    expect(saved[0]).toMatchObject({ swapId: 'db-bench', weight: 40, done: true });
    expect(saved.slice(1).every((s) => s.swapId === to)).toBe(true);
  });

  it('leaves the draft as it is: no done set, or the lift it\'s already on', () => {
    const fresh = draft();
    expect(finishOn(fresh, 'chest-press', 'db-bench', true)).toBe(fresh);
    const d = logged();
    expect(finishOn(d, 'chest-press', 'db-bench', true)).toBe(d);
  });

  it('Not at this gym (busy false) doesn\'t add it to the busy list; another unit\'s history leaves the weight', () => {
    const d = logged();
    const to = restOptions(d, 'chest-press')[0]!.id;
    const next = finishOn(d, 'chest-press', to, false, { [to]: { ...last(10), unit: 'kg' } });
    expect(next.busy).not.toContain('db-bench');
    expect(next.exercises['chest-press'].weightText).toBe('40');
  });
});

it('an optional set added before the swap goes to the new lift too, and ticks as it (QA 2 on #1150)', () => {
  // Week 1: one set, plus an optional one added before the machine got taken
  const base = logged();
  const added = { ...base, exercises: { ...base.exercises, 'chest-press': addWorkingSet(base.exercises['chest-press'], 10) } };
  const to = restOptions(added, 'chest-press')[0]!.id;
  const next = finishOn(added, 'chest-press', to, true, { [to]: last(25) });
  let x = next.exercises['chest-press'];
  const second = x.sets.map((s, i) => (!s.warmup && !s.done ? i : -1)).filter((i) => i >= 0).at(-1)!;
  expect(variantOfSet(x, second)).toBe(to);
  // Ticked as the screen does (the carried variant, then the tick): saved as the new lift
  x = withCarriedVariant(x, second);
  x = { ...x, sets: toggleSetDone(x.sets, second, T) };
  const saved = toSessionInput({ ...next, exercises: { ...next.exercises, 'chest-press': x } }, T).sets.filter((s) => s.exerciseId === 'chest-press' && !s.warmup && s.done);
  expect(saved.map((s) => s.swapId)).toEqual(['db-bench', to]);
  expect(saved[0]!.weight).toBe(40);
  expect(saved[1]!.weight).toBe(25);
});

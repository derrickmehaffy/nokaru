/**
 * Weight per set (spec 2026-12-02-per-set-weight-and-edit-design.md §2–§3): every set row holds its
 * own weight. The draft's rules (defaults, the lift's weight flowing to untouched sets, "Use for the
 * sets after this", ticks), the warm-up ⋯ actions, persistence, the saved session's sets, the
 * progression with mixed weights, and "Last time" with its fallback.
 */
import Storage from 'expo-sqlite/kv-store';
import { SLOTS, topWorkingWeight } from '@nokaru/shared';

import { setClock } from '@/data/clock';
import type { LastWeight } from '../data';
import {
  addWorkingSet,
  createDraft,
  DRAFT_KEY,
  hasSetAfter,
  loadDraft,
  removeWarmup,
  saveDraft,
  setWeight,
  tickSet,
  toSessionInput,
  upgradeDraft,
  applyToSetsAfter,
  warmupToWorking,
  withSetWeight,
  workingSetWeight,
  type DraftSet,
  type GymDraft,
  type SlotDraft,
} from '../draft';
import { candidatesFor, type SlotId } from '../library';
import { swapTo } from '../swap';
import { hintFor, lastGroups, lastLine, lastLineFit } from '../progress';
import type { WorkoutSet } from '../schema';
import { syncWarmups } from '../warmupSync';

const UUID = '00000000-0000-4000-8000-000000000001';
const NO_LAST_USED = Object.fromEntries(SLOTS.map((s) => [s, null])) as Record<SlotId, string | null>;
const T = Date.parse('2026-11-29T18:00:00.000Z');

beforeEach(() => setClock(() => T));
afterEach(() => {
  setClock(null);
  Storage.removeItemSync(DRAFT_KEY);
});

const fresh = (): GymDraft =>
  createDraft({ clientId: UUID, sequenceNo: 4, localDate: '2026-11-29', now: T, gym: null, lastUsed: NO_LAST_USED, last: {} });
/** Leg press at `weight`, with its warm-up rows brought in line (auto). */
function legsAt(weight: string): GymDraft {
  const d = fresh();
  const withWeight = { ...d, exercises: { ...d.exercises, 'leg-press': { ...d.exercises['leg-press'], weightText: weight } } };
  return syncWarmups(withWeight, { mode: 'auto' });
}
const legs = (d: GymDraft) => d.exercises['leg-press'];
const withLegs = (d: GymDraft, fn: (x: SlotDraft) => SlotDraft): GymDraft => ({
  ...d,
  exercises: { ...d.exercises, 'leg-press': fn(d.exercises['leg-press']) },
});
const weights = (x: SlotDraft) => x.sets.map((_, i) => setWeight(x, i));
const workIdx = (x: SlotDraft, n: number) => x.sets.findIndex((s) => !s.warmup && s.setIndex === n);
const savedLegs = (d: GymDraft) => toSessionInput(d, T + 60_000).sets.filter((s) => s.exerciseId === 'leg-press');

describe('defaults and the lift weight', () => {
  it("a working set with no weight of its own shows and saves the lift's weight", () => {
    const x = legs(legsAt('90'));
    const [w1, w2, ...work] = x.sets;
    expect(w1.warmup && w2.warmup).toBe(true);
    expect(work.length).toBeGreaterThan(0);
    for (const s of work) expect(workingSetWeight(s, 90)).toBe(90);
    // Warm-ups default to the #466 suggestion (half, then three quarters).
    expect(weights(x)).toEqual([45, 65, ...work.map(() => 90)]);
  });

  it("changing the lift's weight moves every working set that isn't done and wasn't changed on its own", () => {
    let d = legsAt('90');
    const one = workIdx(legs(d), 1);
    const two = workIdx(legs(d), 2);
    d = withLegs(d, (x) => ({ ...x, sets: withSetWeight(x.sets, two, 80) }));
    d = withLegs(d, (x) => ({ ...x, sets: tickSet(x.sets, one, T, setWeight(x, one)) }));
    d = withLegs(d, (x) => ({ ...x, weightText: '100' }));
    const x = legs(d);
    // Set 1 was done at 90 and never changes by itself; Set 2 keeps its own 80; the rest follow 100.
    expect(setWeight(x, one)).toBe(90);
    expect(setWeight(x, two)).toBe(80);
    for (let i = two + 1; i < x.sets.length; i++) expect(setWeight(x, i)).toBe(100);
  });

  it('a set changed on its own keeps its value; a done set keeps what was lifted', () => {
    const sets: DraftSet[] = [
      { setIndex: 1, warmup: false, reps: 10, done: false },
      { setIndex: 2, warmup: false, reps: 10, done: false },
    ];
    const own = withSetWeight(sets, 1, 92.5);
    expect(own[1]).toMatchObject({ weight: 92.5, adjusted: true });
    expect(own[0]).toBe(sets[0]);
    // Ticked: the weight shown is kept. Unticked: it follows the lift again.
    const ticked = tickSet(sets, 0, T, 90);
    expect(ticked[0]).toMatchObject({ done: true, weight: 90, doneAt: T });
    const unticked = tickSet(ticked, 0, T + 1, 95);
    expect(unticked[0]).toEqual({ setIndex: 1, warmup: false, reps: 10, done: false });
    // An own weight stays through a tick and an untick.
    const ownTicked = tickSet(tickSet(own, 1, T, 92.5), 1, T + 1, 92.5);
    expect(ownTicked[1]).toMatchObject({ done: false, weight: 92.5, adjusted: true });
  });

  it('a working set ticked with no weight yet (a blank field) keeps following the lift', () => {
    const sets: DraftSet[] = [{ setIndex: 1, warmup: false, reps: 10, done: false }];
    const ticked = tickSet(sets, 0, T, 0);
    expect(ticked[0].weight).toBeUndefined();
    expect(workingSetWeight(ticked[0], 85)).toBe(85);
  });

  it('a warm-up ticked keeps its weight, 0 included (as #466)', () => {
    const sets: DraftSet[] = [{ setIndex: 0, warmup: true, reps: 8, done: false }];
    expect(tickSet(sets, 0, T, 0)[0]).toMatchObject({ done: true, weight: 0 });
  });

  it('a new set ("+ set") takes the own weight of the working set above, else follows the lift', () => {
    const x = legs(legsAt('90'));
    const plain = addWorkingSet(x, 10);
    expect(plain.sets[plain.sets.length - 1]).toEqual({ setIndex: x.sets.filter((s) => !s.warmup).length + 1, warmup: false, reps: 10, done: false });
    const last = x.sets.length - 1;
    const owned = addWorkingSet({ ...x, sets: withSetWeight(x.sets, last, 70) }, 10);
    expect(owned.sets[owned.sets.length - 1]).toMatchObject({ weight: 70, adjusted: true });
  });
});

describe('a swap', () => {
  it("drops the working sets' own weights (they were for the other exercise); warm-ups keep theirs", () => {
    let d = legsAt('90');
    d = withLegs(d, (x) => ({ ...x, sets: applyToSetsAfter(x.sets, 0, 80) }));
    const other = candidatesFor('leg-press').find((c) => c.id !== 'leg-press')!;
    const swapped = legs(swapTo(d, 'leg-press', other.id));
    expect(swapped.sets.filter((s) => !s.warmup).every((s) => s.weight === undefined && s.adjusted === undefined)).toBe(true);
    expect(swapped.sets.filter((s) => s.warmup).every((s) => s.weight === 80 && s.adjusted)).toBe(true);
  });
});

describe('"Use for the sets after this"', () => {
  it('sets this set and every later set that isn\'t done; earlier and done sets keep theirs', () => {
    const sets: DraftSet[] = [
      { setIndex: 0, warmup: true, reps: 8, done: true, weight: 45 },
      { setIndex: 1, warmup: false, reps: 10, done: false },
      { setIndex: 2, warmup: false, reps: 10, done: true, weight: 90 },
      { setIndex: 3, warmup: false, reps: 10, done: false },
    ];
    const out = applyToSetsAfter(sets, 1, 85);
    expect(out[0]).toBe(sets[0]);
    expect(out[1]).toMatchObject({ weight: 85, adjusted: true });
    expect(out[2]).toBe(sets[2]);
    expect(out[3]).toMatchObject({ weight: 85, adjusted: true });
    expect(hasSetAfter(sets, 1)).toBe(true);
    expect(hasSetAfter(sets, 3)).toBe(false);
    expect(hasSetAfter(out.map((s) => ({ ...s, done: true })), 0)).toBe(false);
  });

  it("from a warm-up: the owner's case, the warm-up and the sets after it at 90", () => {
    let d = legsAt('90');
    d = withLegs(d, (x) => ({ ...x, sets: applyToSetsAfter(x.sets, 0, 90) }));
    expect(weights(legs(d))).toEqual(legs(d).sets.map(() => 90));
    // The lift's weight field is unchanged.
    expect(legs(d).weightText).toBe('90');
  });
});

describe('the warm-up ⋯ actions', () => {
  it("Make it a working set: Set 1 at the warm-up's weight, the others move up, saved warmup:false", () => {
    let d = legsAt('90');
    const before = legs(d).sets.filter((s) => !s.warmup).length;
    // The owner's case: warm-up 1 changed to 90 and done, then made a working set.
    d = withLegs(d, (x) => ({ ...x, sets: withSetWeight(x.sets, 0, 90) }));
    d = withLegs(d, (x) => ({ ...x, sets: tickSet(x.sets, 0, T, setWeight(x, 0)) }));
    d = withLegs(d, (x) => warmupToWorking(x, 0, setWeight(x, 0)));
    const x = legs(d);
    expect(x.warmupsFixed).toBe(true);
    // Warm-up 2 stays a warm-up and first; the made set is Set 1, then the old Set 1 as Set 2…
    expect(x.sets.map((s) => [s.warmup, s.setIndex])).toEqual([[true, 0], ...Array.from({ length: before + 1 }, (_, i) => [false, i + 1])]);
    expect(x.sets[1]).toMatchObject({ warmup: false, setIndex: 1, weight: 90, adjusted: true, done: true, doneAt: T, reps: 8 });
    expect(x.sets[1].step).toBeUndefined();
    const saved = savedLegs(d);
    expect(saved.map((s) => [s.warmup, s.setIndex, s.weight])).toEqual([
      [true, 0, 65],
      ...Array.from({ length: before + 1 }, (_, i) => [false, i + 1, 90]),
    ]);
    expect(saved[1]).toMatchObject({ done: true, reps: 8 });
    // It counts: it is a done working set at the top weight.
    expect(topWorkingWeight(saved.map((s) => ({ ...s })), 'external')).toMatchObject({ weight: 90 });
  });

  it('the warm-up rows stay as left after either action: none comes back with a weight change', () => {
    let d = legsAt('90');
    d = withLegs(d, (x) => removeWarmup(x, 1));
    expect(legs(d).sets.filter((s) => s.warmup)).toHaveLength(1);
    // Before the fix, syncWarmups put the ramp straight back.
    d = withLegs(d, (x) => ({ ...x, weightText: '120' }));
    const synced = syncWarmups(d, { mode: 'auto' });
    expect(synced).toBe(d);
    d = withLegs(d, (x) => removeWarmup(x, 0));
    expect(legs(syncWarmups(d, { mode: 'auto' })).sets.some((s) => s.warmup)).toBe(false);
    // Saved: no warm-up, working sets 1…n, none shifted.
    const saved = savedLegs(d);
    expect(saved.every((s) => !s.warmup)).toBe(true);
    expect(saved.map((s) => s.setIndex)).toEqual(saved.map((_, i) => i + 1));
  });

  it('only acts on a warm-up row', () => {
    const x = legs(legsAt('90'));
    const one = workIdx(x, 1);
    expect(warmupToWorking(x, one, 90)).toBe(x);
    expect(removeWarmup(x, one)).toBe(x);
  });
});

describe('persistence', () => {
  it('a draft with per-set weights round-trips through the store', () => {
    let d = legsAt('90');
    d = withLegs(d, (x) => ({ ...x, sets: applyToSetsAfter(x.sets, workIdx(x, 2), 80) }));
    d = withLegs(d, (x) => removeWarmup(x, 1));
    saveDraft(d);
    const back = loadDraft()!;
    expect(back.exercises['leg-press']).toEqual(legs(d));
    expect(weights(back.exercises['leg-press'])).toEqual(weights(legs(d)));
  });

  it('an old draft (no working-set weights, no warmupsFixed) loads as it was', () => {
    const d = legsAt('90');
    const old = JSON.parse(JSON.stringify(d)) as GymDraft;
    const back = upgradeDraft(old)!;
    expect(back.exercises['leg-press']).toEqual(legs(d));
    expect(back.exercises['leg-press'].warmupsFixed).toBeUndefined();
    expect(weights(back.exercises['leg-press'])).toEqual(weights(legs(d)));
  });

  it('a bad stored weight or flag is dropped (the set shows its default), not the draft', () => {
    const d = legsAt('90');
    const raw = JSON.parse(JSON.stringify(d)) as Record<string, unknown> & { exercises: Record<string, { sets: Record<string, unknown>[]; warmupsFixed?: unknown }> };
    raw.exercises['leg-press'].sets[2] = { ...raw.exercises['leg-press'].sets[2], weight: 'heavy', adjusted: 'yes' };
    raw.exercises['leg-press'].warmupsFixed = 1;
    const back = upgradeDraft(raw)!;
    const x = back.exercises['leg-press'];
    expect(x.sets[2].weight).toBeUndefined();
    expect(x.sets[2].adjusted).toBeUndefined();
    expect(x.warmupsFixed).toBeUndefined();
    expect(setWeight(x, 2)).toBe(90);
  });
});

describe('the saved session', () => {
  it("carries each set's own weight", () => {
    let d = legsAt('90');
    const two = workIdx(legs(d), 2);
    d = withLegs(d, (x) => ({ ...x, sets: withSetWeight(x.sets, two, 80) }));
    d = withLegs(d, (x) => ({ ...x, sets: x.sets.map((s, i) => tickSet([s], 0, T, setWeight(x, i))[0]) }));
    const saved = savedLegs(d);
    expect(saved.map((s) => s.weight)).toEqual(weights(legs(d)));
    // Two warm-ups take setIndex 0 and 1, so the working sets are saved from 2 on (as #466).
    const work = saved.filter((s) => !s.warmup);
    expect(work.map((s) => s.weight)).toEqual([90, 80, ...work.slice(2).map(() => 90)]);
  });

  it("the owner's case: a warm-up set to 90 is saved as 90, not the 45 suggestion", () => {
    let d = legsAt('90');
    d = withLegs(d, (x) => ({ ...x, sets: withSetWeight(x.sets, 0, 90) }));
    d = withLegs(d, (x) => ({ ...x, sets: tickSet(x.sets, 0, T, setWeight(x, 0)) }));
    const warm = savedLegs(d).find((s) => s.warmup && s.setIndex === 0)!;
    expect(warm).toMatchObject({ weight: 90, done: true, warmup: true });
  });
});

// --- progression and "Last time" -------------------------------------------------------------

const set = (setIndex: number, weight: number, reps: number | null, over: Partial<WorkoutSet> = {}): WorkoutSet => ({
  exerciseId: 'leg-press',
  setIndex,
  warmup: false,
  weight,
  unit: 'lb',
  reps,
  done: true,
  ...over,
});
function lastOf(sets: WorkoutSet[]): LastWeight {
  const top = topWorkingWeight(sets, 'external')!;
  const working = sets.filter((s) => s.done && !s.warmup).sort((a, b) => a.setIndex - b.setIndex);
  return { weight: top.weight, unit: top.unit, reps: working.map((s) => s.reps), sequenceNo: 3, sets, previousTop: null };
}

describe('progression with mixed weights (shared progressionHint, unchanged)', () => {
  it('a lighter back-off set never holds the next increase back: the top set hit the range', () => {
    // Leg press 10–15: 90 × 15 then a back-off 70 × 9.
    const hint = hintFor(lastOf([set(1, 90, 15), set(2, 70, 9)]), 'leg-press');
    expect(hint).toMatchObject({ type: 'addWeight', nextWeight: 95 });
  });

  it('a heavier single set sets the top: its reps decide', () => {
    const hint = hintFor(lastOf([set(1, 80, 15), set(2, 90, 11)]), 'leg-press');
    expect(hint).toMatchObject({ type: 'hold', nextWeight: 90 });
    expect(lastOf([set(1, 80, 15), set(2, 90, 11)]).weight).toBe(90);
  });

  it('every set at the top counts: one short set at the top holds the weight', () => {
    expect(hintFor(lastOf([set(1, 90, 15), set(2, 90, 15)]), 'leg-press')).toMatchObject({ type: 'addWeight' });
    expect(hintFor(lastOf([set(1, 90, 15), set(2, 90, 11)]), 'leg-press')).toMatchObject({ type: 'hold', nextWeight: 90 });
  });

  it("a warm-up at the working weight doesn't count; made a working set, it does", () => {
    const asWarmup = lastOf([set(0, 90, 8, { warmup: true }), set(1, 90, 15)]);
    expect(hintFor(asWarmup, 'leg-press')).toMatchObject({ type: 'addWeight' });
    // The same 8 reps as a working set at the top: not every top set hit the range.
    const asWorking = lastOf([set(1, 90, 8), set(2, 90, 15)]);
    expect(hintFor(asWorking, 'leg-press')).toMatchObject({ type: 'hold' });
  });
});

describe('"Last time" per set (PM ruling 2)', () => {
  it('one weight: the line as before', () => {
    const last = lastOf([set(1, 90, 12), set(2, 90, 12)]);
    expect(lastGroups(last)).toHaveLength(1);
    expect(lastLine(last, 'leg-press', null)).toBe('Last time: 90 lb × 12/12');
    expect(lastLine(last, 'leg-press', null, false, 'top')).toBe('Last time: 90 lb × 12/12');
  });

  it('different weights: each weight with its unit and its reps, in set order', () => {
    const last = lastOf([set(1, 90, 12), set(2, 90, 12), set(3, 80, 10)]);
    expect(lastLine(last, 'leg-press', null)).toBe('Last time: 90 lb × 12/12, 80 lb × 10');
    expect(lastLine(last, 'leg-press', null, true)).toBe('Last time: 90 pounds × 12/12, 80 pounds × 10');
    expect(lastLine(last, 'leg-press', 'Downtown')).toBe('Last time: 90 lb × 12/12, 80 lb × 10 at Downtown');
    // Not merged when the same weight comes back later: the order is what was done.
    const zigzag = lastOf([set(1, 45, 10), set(2, 90, 10), set(3, 45, 12)]);
    expect(lastLine(zigzag, 'leg-press', null)).toBe('Last time: 45 lb × 10, 90 lb × 10, 45 lb × 12');
    // Warm-ups and sets not done never show.
    const withWarm = lastOf([set(0, 45, 8, { warmup: true }), set(1, 90, 12), set(2, 85, 10), set(3, 85, null, { done: false })]);
    expect(lastLine(withWarm, 'leg-press', null)).toBe('Last time: 90 lb × 12, 85 lb × 10');
  });

  it("the fallback: the top weight's sets only", () => {
    const last = lastOf([set(1, 80, 12), set(2, 90, 12), set(3, 90, 11), set(4, 70, 9)]);
    expect(lastLine(last, 'leg-press', null, false, 'top')).toBe('Last time: top 90 lb × 12/11');
    expect(lastLine(last, 'leg-press', 'Downtown', true, 'top')).toBe('Last time: top 90 pounds × 12/11 at Downtown');
  });

  it('assisted moves say help, the least help as the top', () => {
    const sets = [set(1, 40, 8, { exerciseId: 'assisted-pullup' }), set(2, 30, 6, { exerciseId: 'assisted-pullup' })];
    const top = topWorkingWeight(sets, 'assisted')!;
    const last: LastWeight = { weight: top.weight, unit: 'lb', reps: [8, 6], sequenceNo: 3, sets, previousTop: null };
    expect(lastLine(last, 'assisted-pullup', null)).toBe('Last time: 40 lb of help × 8, 30 lb of help × 6');
    expect(lastLine(last, 'assisted-pullup', null, false, 'top')).toBe('Last time: top 30 lb of help × 6');
  });

  it('a session saved before per-set weights (no sets kept) reads as before', () => {
    const last: LastWeight = { weight: 90, unit: 'lb', reps: [12, 12], sequenceNo: 3, sets: [], previousTop: null };
    expect(lastLine(last, 'leg-press', null)).toBe('Last time: 90 lb × 12/12');
  });

  it('fits: the list on the cover at 1×, the top set at 2.0× (estimated, then measured)', () => {
    const last = lastOf([set(1, 90, 12), set(2, 90, 12), set(3, 80, 10)]);
    // The cover card's inner width: 360 − 32 − 24.
    const room = 304;
    expect(lastLineFit(last, 'leg-press', null, room, 1)).toBe('sets');
    expect(lastLineFit(last, 'leg-press', null, room, 2)).toBe('top');
    // Measured widths win once both lines are measured.
    const full = lastLine(last, 'leg-press', null);
    const top = lastLine(last, 'leg-press', null, false, 'top');
    expect(lastLineFit(last, 'leg-press', null, room, 2, (l) => ({ [full]: 290, [top]: 200 })[l])).toBe('sets');
    expect(lastLineFit(last, 'leg-press', null, room, 1, (l) => ({ [full]: 310, [top]: 200 })[l])).toBe('top');
    // Only one measured yet: the estimate decides.
    expect(lastLineFit(last, 'leg-press', null, room, 1, (l) => (l === full ? 999 : undefined))).toBe('sets');
    // One weight: nothing to choose.
    expect(lastLineFit(lastOf([set(1, 90, 12)]), 'leg-press', null, 10, 2)).toBe('sets');
  });
});

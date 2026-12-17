/**
 * Added lifts in the gym draft and the saved session (lift library; docs/contracts/gym.md "Added
 * lifts in `slots`"). Pure: the draft and toSessionInput.
 */
import { SLOTS, SlotOutcomes, WorkoutSessionInput, setsFor, weekOf } from '@nokaru/shared';

import type { LastWeight } from '../data';
import {
  addedSlotOutcomes,
  addLift,
  capSets,
  createDraft,
  doneSetCount,
  hasLoggedSet,
  inSessionIds,
  MAX_ADDED_LIFTS,
  removeAddedLift,
  setsLeft,
  skipAddedLift,
  toSessionInput,
  turnOffWarmups,
  updateAdded,
  upgradeDraft,
  type GymDraft,
} from '../draft';
import { ALL_LIFTS, type SlotId } from '../library';
import type { WorkoutSet } from '../schema';
import { syncWarmups } from '../warmupSync';

const UUID = '00000000-0000-4000-8000-000000000001';
const NO_LAST_USED = Object.fromEntries(SLOTS.map((s) => [s, null])) as Record<SlotId, string | null>;
const T = Date.parse('2026-11-29T18:00:00.000Z');
const SEQ = 4;

const draft = (over: Partial<Parameters<typeof createDraft>[0]> = {}): GymDraft =>
  createDraft({ clientId: UUID, sequenceNo: SEQ, localDate: '2026-11-29', now: T, gym: null, lastUsed: NO_LAST_USED, last: {}, ...over });

/** Ticks every working set of an added lift, `at` apart from T by its place. */
const tickAdded = (d: GymDraft, id: string, at: number): GymDraft =>
  updateAdded(d, id, (a) => ({ ...a, weightText: '95', sets: a.sets.map((s) => (s.warmup ? s : { ...s, done: true, doneAt: at, reps: 10 })) }));

/** Catalogue lifts that aren't plan slots or swaps, for adding many. */
const extras = ALL_LIFTS.filter((l) => l.slot === null).map((l) => l.id);

describe('addLift', () => {
  it("appends a catalogue lift with the plan week's working sets and its warm-up row", () => {
    const d = addLift(draft(), 'barbell-deadlift');
    expect(d.added).toHaveLength(1);
    const a = d.added![0];
    expect(a.id).toBe('barbell-deadlift');
    const working = a.sets.filter((s) => !s.warmup);
    expect(working).toHaveLength(setsFor({ planWeek: weekOf(SEQ).planWeek, exercise: 'barbell-deadlift', lighterWeek: false }).requiredSets);
    expect(a.sets.some((s) => s.warmup)).toBe(true);
    // First time: a barbell lift starts at the empty bar (QA 2 on 1.9.1), lb; anything else blank
    expect(a.weightText).toBe('45');
    expect(a.unit).toBe('lb');
    expect(addLift(draft(), 'db-row').added![0].weightText).toBe('');
  });

  it('a lighter day adds the lighter week', () => {
    const d = addLift(draft({ lighter: true }), 'barbell-deadlift');
    const working = d.added![0].sets.filter((s) => !s.warmup);
    expect(working).toHaveLength(setsFor({ planWeek: weekOf(SEQ).planWeek, exercise: 'barbell-deadlift', lighterWeek: true }).requiredSets);
  });

  it('pre-fills from its own history (the progression), like a slot', () => {
    const last: Record<string, LastWeight> = {
      'barbell-deadlift': {
        weight: 95,
        unit: 'lb',
        reps: [10],
        sequenceNo: 3,
        sets: [{ exerciseId: 'barbell-deadlift', setIndex: 1, warmup: false, weight: 95, unit: 'lb', reps: 10, done: true }],
        previousTop: null,
      },
    };
    const d = addLift(draft(), 'barbell-deadlift', { last });
    expect(d.added![0].weightText).not.toBe('');
  });

  it('refuses a plan slot, a lift already in the session, a non-catalogue id and a 9th lift', () => {
    const base = draft();
    expect(addLift(base, 'leg-press')).toBe(base);
    expect(addLift(base, 'nope')).toBe(base);
    const once = addLift(base, 'barbell-deadlift');
    expect(addLift(once, 'barbell-deadlift')).toBe(once);
    // A slot's current pick (here the main lift) is in the session too
    expect(inSessionIds(base).has('leg-press')).toBe(true);
    let full = base;
    for (const id of extras.slice(0, MAX_ADDED_LIFTS)) full = addLift(full, id);
    expect(full.added).toHaveLength(MAX_ADDED_LIFTS);
    expect(addLift(full, extras[MAX_ADDED_LIFTS])).toBe(full);
  });

  it('kept and not-set-up flags', () => {
    const d = addLift(draft(), 'barbell-deadlift', { kept: true, notSetUp: true });
    expect(d.added![0]).toMatchObject({ kept: true, notSetUp: true });
  });
});

describe('remove and skip', () => {
  it('removes before any tick, never after', () => {
    const d = addLift(draft(), 'barbell-deadlift');
    expect(removeAddedLift(d, 'barbell-deadlift').added).toBeUndefined();
    const ticked = tickAdded(d, 'barbell-deadlift', T + 1000);
    expect(removeAddedLift(ticked, 'barbell-deadlift')).toBe(ticked);
  });

  it('a skipped lift counts no sets left and sends none', () => {
    const d = skipAddedLift(addLift(draft(), 'barbell-deadlift'), 'barbell-deadlift', true);
    expect(setsLeft(d)).toBe(setsLeft(draft()));
    const input = toSessionInput(d, T + 3600_000);
    expect(input.sets.some((s) => s.exerciseId === 'barbell-deadlift')).toBe(false);
    expect(input.slots).toEqual([{ exerciseId: 'barbell-deadlift', added: true, outcome: 'skipped', reason: 'other' }]);
    expect(skipAddedLift(d, 'barbell-deadlift', false).added![0].skipped).toBeUndefined();
  });
});

describe('the counts include added lifts', () => {
  it('sets left, done sets and a logged set', () => {
    const base = draft();
    const d = addLift(base, 'barbell-deadlift');
    expect(setsLeft(d)).toBeGreaterThan(setsLeft(base));
    expect(hasLoggedSet(d)).toBe(false);
    const ticked = tickAdded(d, 'barbell-deadlift', T + 1000);
    expect(hasLoggedSet(ticked)).toBe(true);
    expect(doneSetCount(ticked)).toBe(ticked.added![0].sets.filter((s) => !s.warmup).length);
  });
});

describe('toSessionInput', () => {
  it("an added lift's sets go under its own id with no swapId, plus a done slots entry", () => {
    const d = tickAdded(addLift(draft(), 'barbell-deadlift'), 'barbell-deadlift', T + 1000);
    const input = toSessionInput(d, T + 3600_000);
    const mine = input.sets.filter((s) => s.exerciseId === 'barbell-deadlift');
    expect(mine.length).toBeGreaterThan(0);
    for (const s of mine) expect(s.swapId).toBeUndefined();
    expect(mine.filter((s) => !s.warmup).every((s) => s.done && s.weight === 95)).toBe(true);
    expect(input.slots).toEqual([{ exerciseId: 'barbell-deadlift', added: true, outcome: 'done', order: 1 }]);
    // The shared schemas the server runs accept it
    expect(SlotOutcomes.safeParse(input.slots).success).toBe(true);
    expect(WorkoutSessionInput.safeParse({ ...input, planWeek: weekOf(SEQ).planWeek, notes: null }).success).toBe(true);
  });

  it('orders done lifts by their first done set, and leaves out lifts removed', () => {
    let d = draft();
    d = addLift(d, extras[0]);
    d = addLift(d, extras[1]);
    d = addLift(d, extras[2]);
    d = tickAdded(d, extras[0], T + 5000);
    d = tickAdded(d, extras[1], T + 1000);
    d = removeAddedLift(d, extras[2]);
    expect(addedSlotOutcomes(d)).toEqual([
      { exerciseId: extras[0], added: true, outcome: 'done', order: 2 },
      { exerciseId: extras[1], added: true, outcome: 'done', order: 1 },
    ]);
  });

  it('a kept lift this gym is not set up for is skipped with equipment_missing, and sends no sets', () => {
    const d = addLift(draft(), 'barbell-deadlift', { kept: true, notSetUp: true });
    const input = toSessionInput(d, T + 3600_000);
    expect(input.slots).toEqual([{ exerciseId: 'barbell-deadlift', added: true, outcome: 'skipped', reason: 'equipment_missing' }]);
    expect(input.sets.some((s) => s.exerciseId === 'barbell-deadlift')).toBe(false);
  });

  it('a plan-only session sends no slots key (its body is unchanged)', () => {
    expect('slots' in toSessionInput(draft(), T + 3600_000)).toBe(false);
  });
});

describe('capSets', () => {
  const set = (i: number, done: boolean): WorkoutSet => ({ exerciseId: 'leg-press', setIndex: i, warmup: false, weight: 50, unit: 'lb', reps: done ? 10 : null, done });

  it('drops not-done sets from the end first, never a done one while any not-done is left', () => {
    const sets = [...Array.from({ length: 50 }, (_, i) => set(i, true)), ...Array.from({ length: 15 }, (_, i) => set(50 + i, false))];
    const out = capSets(sets);
    expect(out).toHaveLength(60);
    expect(out.filter((s) => s.done)).toHaveLength(50);
  });

  it('at or under the cap, unchanged', () => {
    const sets = Array.from({ length: 60 }, (_, i) => set(i, false));
    expect(capSets(sets)).toBe(sets);
  });
});

describe('warm-ups', () => {
  it('turning warm-ups off removes the added lifts’ undone warm-up rows too, and syncWarmups leaves them', () => {
    const d = turnOffWarmups(addLift(draft(), 'barbell-deadlift'));
    expect(d.added![0].sets.some((s) => s.warmup)).toBe(false);
    expect(d.added![0].warmupsFixed).toBe(true);
    expect(syncWarmups(d, { mode: 'auto' }).added![0].sets.some((s) => s.warmup)).toBe(false);
  });

  it('Settings › Warm-up sets › Off takes the added lift’s warm-up away', () => {
    const d = addLift(draft(), 'barbell-deadlift');
    expect(syncWarmups(d, { mode: 'off' }).added![0].sets.some((s) => s.warmup)).toBe(false);
  });
});

describe('upgradeDraft', () => {
  const stored = (d: GymDraft) => JSON.parse(JSON.stringify(d)) as unknown;

  it('a draft from before the lift library resumes with no added lifts', () => {
    const d = upgradeDraft(stored(draft()))!;
    expect(d).not.toBeNull();
    expect(d.added).toBeUndefined();
  });

  it('keeps valid added lifts and drops a plan slot id, a duplicate and a damaged entry, never the draft', () => {
    const d = addLift(addLift(draft(), 'barbell-deadlift', { kept: true }), extras[0]);
    const raw = stored(d) as { added: unknown[] };
    raw.added.push({ ...(raw.added[0] as object) }, { ...(raw.added[1] as object), id: 'leg-press' }, { id: extras[3], sets: 'x', weightText: '' }, 7);
    const back = upgradeDraft(raw)!;
    expect(back).not.toBeNull();
    expect(back.added!.map((a) => a.id)).toEqual(['barbell-deadlift', extras[0]]);
    expect(back.added![0].kept).toBe(true);
  });
});

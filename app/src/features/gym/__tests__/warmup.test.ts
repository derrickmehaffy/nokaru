/**
 * Warm-up (ramp) sets, the logic (warmup.ts, warmupSync.ts, draft.ts): the ramp maths in lb and kg
 * with the 2-step rule at its edge, plate snapping and the sled floor, which lifts get warm-ups (the
 * first-lift rule with a swap and with Start now), Off, the saved weights, progression and PBs
 * unaffected, old drafts, the spoken labels and the copy's wording.
 */
import Storage from 'expo-sqlite/kv-store';
import { SLOTS } from '@nokaru/shared';

import { createDb } from '@/data/db';
import { copy, type CopyKey } from '../copy';
import { lastWeights, saveSession } from '../data';
import { createDraft, startNow, toggleSetDone, toSessionInput, upgradeDraft, type GymDraft, type SlotDraft } from '../draft';
import type { SlotId } from '../library';
import { personalBests } from '../personalBest';
import { hintFor } from '../progress';
import { nextTimeLines } from '../reviewNextTime';
import type { WorkoutSet } from '../schema';
import type { PlateSetup } from '../plates';
import {
  RAMP_MIN_STEPS,
  WARMUP_1_PCT,
  WARMUP_1_REPS,
  WARMUP_1_REST_SECONDS,
  WARMUP_2_PCT,
  WARMUP_2_REPS,
  WARMUP_2_REST_SECONDS,
  snapWarmup,
  warmupPlan,
  warmupRestSeconds,
  warmupSpoken,
  warmupValueText,
} from '../warmup';
import { resetWarmupModeCache, setWarmupMode, warmupMode, WARMUP_SETS_KEY } from '../warmupSetting';
import { firstLiftSlot, syncWarmups } from '../warmupSync';

const T = Date.parse('2026-11-29T18:00:00.000Z');
const NO_LAST_USED = Object.fromEntries(SLOTS.map((s) => [s, null])) as Record<SlotId, string | null>;
const fresh = (): GymDraft =>
  createDraft({ clientId: 'c0000000-0000-4000-8000-000000000001', sequenceNo: 1, localDate: '2026-11-29', now: T, gym: null, lastUsed: NO_LAST_USED, last: {} });
const withWeight = (d: GymDraft, slot: SlotId, weightText: string, unit: 'lb' | 'kg' = 'lb'): GymDraft => ({
  ...d,
  exercises: { ...d.exercises, [slot]: { ...d.exercises[slot], weightText, unit } },
});
const patch = (d: GymDraft, slot: SlotId, fn: (x: SlotDraft) => SlotDraft): GymDraft => ({ ...d, exercises: { ...d.exercises, [slot]: fn(d.exercises[slot]) } });
const auto = (d: GymDraft, platesOf?: (s: SlotId) => PlateSetup | null) => syncWarmups(d, { mode: 'auto', platesOf });
const warmRows = (d: GymDraft, slot: SlotId) => d.exercises[slot].sets.filter((s) => s.warmup);

describe('the constants: one place, the PM numbers', () => {
  it('50% × 8 then 75% × 4; a ramp from 2 steps; rests 45 s and 60 s', () => {
    expect([WARMUP_1_PCT, WARMUP_1_REPS, WARMUP_1_REST_SECONDS]).toEqual([0.5, 8, 45]);
    expect([WARMUP_2_PCT, WARMUP_2_REPS, WARMUP_2_REST_SECONDS]).toEqual([0.75, 4, 60]);
    expect(RAMP_MIN_STEPS).toBe(2);
    expect(warmupRestSeconds(1)).toBe(45);
    expect(warmupRestSeconds(2)).toBe(60);
  });
});

describe('the ramp maths', () => {
  it('lb: snaps down to 5 lb; the ramp only from two steps above warm-up 1', () => {
    expect(warmupPlan(90, 'lb')).toEqual([
      { step: 1, weight: 45, reps: 8 },
      { step: 2, weight: 65, reps: 4 },
    ]);
    // 92.5: 46.25 → 45, 69.375 → 65.
    expect(warmupPlan(92.5, 'lb').map((p) => p.weight)).toEqual([45, 65]);
    // The edge: 40 lb → 20 and 30 (exactly 2 steps): a ramp. 35 lb → 15 and 25 (2 steps): a ramp.
    expect(warmupPlan(40, 'lb').map((p) => p.weight)).toEqual([20, 30]);
    expect(warmupPlan(35, 'lb').map((p) => p.weight)).toEqual([15, 25]);
    // 30 lb → 15 and 20 (one step): no ramp. 25 lb → 10 and 15: none.
    expect(warmupPlan(30, 'lb').map((p) => p.weight)).toEqual([15]);
    expect(warmupPlan(25, 'lb').map((p) => p.weight)).toEqual([10]);
    // No 100 lb cut-off: heavy loads ramp too, and nothing caps it.
    expect(warmupPlan(300, 'lb').map((p) => p.weight)).toEqual([150, 225]);
  });

  it('kg: snaps down to 2.5 kg; the same 2-step rule', () => {
    expect(warmupPlan(40, 'kg').map((p) => p.weight)).toEqual([20, 30]);
    // 20 kg → 10 and 15 (two 2.5 kg steps): a ramp.
    expect(warmupPlan(20, 'kg').map((p) => p.weight)).toEqual([10, 15]);
    // 17.5 kg → 7.5 (8.75) and 12.5 (13.125): two steps, a ramp; 15 kg → 7.5 and 10 (11.25): one, none.
    expect(warmupPlan(17.5, 'kg').map((p) => p.weight)).toEqual([7.5, 12.5]);
    expect(warmupPlan(15, 'kg').map((p) => p.weight)).toEqual([7.5]);
    // Hundredths, never float drift: 0.75 × 92.5 kg = 69.375 → 67.5.
    expect(warmupPlan(92.5, 'kg').map((p) => p.weight)).toEqual([45, 67.5]);
  });

  it('no working weight yet: one warm-up of 8 with no weight', () => {
    expect(warmupPlan(0, 'lb')).toEqual([{ step: 1, weight: 0, reps: 8 }]);
    expect(warmupPlan(Number.NaN, 'kg')).toEqual([{ step: 1, weight: 0, reps: 8 }]);
  });
});

describe('plates: loadable weights at or below, never below the sled', () => {
  const sled = (base: number, available: number[] = [45, 25, 10, 5, 2.5]): PlateSetup => ({ family: 'leg-press', base, available, unit: 'lb', unitMismatch: false });

  it('snaps down to what loads', () => {
    // Sled 90 with 45s and 25s only: the totals are 90, 140, 180, 190, …; 135 → 90, 142 → 140.
    expect(snapWarmup(135, 'lb', sled(90, [45, 25]))).toBe(90);
    expect(snapWarmup(142, 'lb', sled(90, [45, 25]))).toBe(140);
    // Full plate set: 2.5 lb plates, 5 lb steps from the sled.
    expect(snapWarmup(137, 'lb', sled(90))).toBe(135);
  });

  it('never below the sled', () => {
    expect(snapWarmup(40, 'lb', sled(90))).toBe(90);
    // A lift of 120 on a 90 lb sled: both warm-ups would be under or at the sled: one warm-up, the sled.
    expect(warmupPlan(120, 'lb', sled(90))).toEqual([{ step: 1, weight: 90, reps: 8 }]);
  });

  it('steps are loadable steps: with only 45s and 25s, the ramp needs two loadable weights above warm-up 1', () => {
    // 300 lb on a 90 lb sled with 45s and 25s: 150 → 140 (90 + 2×25), 225 → 190 (90 + 2×50).
    const plan = warmupPlan(300, 'lb', sled(90, [45, 25]));
    expect(plan[0].weight).toBe(140);
    expect(plan[1].weight).toBe(190); // 90 + 2×50 (two 25s): the most at or below 225
    // 200 lb: 100 → 90 (the sled), 150 → 140; loadable above 90: 140 only (one step): no ramp.
    expect(warmupPlan(200, 'lb', sled(90, [45, 25])).map((p) => p.weight)).toEqual([90]);
    // The same weights on the full set are 2 grid steps apart: a ramp.
    expect(warmupPlan(200, 'lb', sled(90)).map((p) => p.weight)).toEqual([100, 150]);
  });

  it('plates in another unit: the grid (no conversion, PM)', () => {
    const kgPlates: PlateSetup = { family: 'leg-press', base: 40, available: [20, 10], unit: 'kg', unitMismatch: true };
    expect(warmupPlan(90, 'lb', kgPlates).map((p) => p.weight)).toEqual([45, 65]);
  });
});

describe('which lifts: the library\'s warm-up lifts, plus the first lift actually started', () => {
  it('a fresh day: leg press (first, and a warm-up lift) and seated row; nothing else', () => {
    const d = auto(fresh());
    const has = (SLOTS as readonly SlotId[]).filter((s) => warmRows(d, s).length > 0);
    expect(has).toEqual(['leg-press', 'seated-row']);
    expect(firstLiftSlot(d)).toBe('leg-press');
  });

  it('Start now on a later lift before any tick: that lift is the first, and gets a warm-up', () => {
    const d = auto(startNow(fresh(), 'chest-press'));
    expect(firstLiftSlot(d)).toBe('chest-press');
    expect(warmRows(d, 'chest-press')).toHaveLength(1);
    // Leg press keeps its own (the library's).
    expect(warmRows(d, 'leg-press')).toHaveLength(1);
  });

  it('the first started is fixed by the first tick: a later Start now moves nothing, and an untouched first-lift warm-up goes', () => {
    let d = auto(startNow(fresh(), 'chest-press'));
    // Chest press's Set 1 is ticked first (its warm-up skipped): chest press is the first lift.
    d = patch(d, 'chest-press', (x) => ({ ...x, sets: toggleSetDone(x.sets, 1, T) }));
    d = auto(startNow(d, 'shoulder-press'));
    expect(firstLiftSlot(d)).toBe('chest-press');
    expect(warmRows(d, 'shoulder-press')).toHaveLength(0);
    expect(warmRows(d, 'chest-press')).toHaveLength(1);
  });

  it('a lift that started without one never gets a warm-up after the fact', () => {
    // Chest press opened by a row tap (no Start now) and its set ticked: it is the first started.
    let d = auto(fresh());
    d = patch(d, 'chest-press', (x) => ({ ...x, sets: toggleSetDone(x.sets, 0, T) }));
    d = auto(d);
    expect(firstLiftSlot(d)).toBe('chest-press');
    expect(warmRows(d, 'chest-press')).toHaveLength(0);
  });

  it('#1125: an assisted lift never gets a warm-up, even as the first lift (its weight is help: a lighter warm-up would be harder)', () => {
    // The assisted pull-up started first, 40 lb of help: no rows at 20 or 30 lb of help
    // Swapped before Start now (Start now holds the exercise it was chosen on: a later swap ends it)
    let d = patch(fresh(), 'lat-pulldown' as SlotId, (x) => ({ ...x, exercise: 'assisted-pullup', status: 'swap', weightText: '40' }));
    d = auto(startNow(d, 'lat-pulldown' as SlotId));
    expect(firstLiftSlot(d)).toBe('lat-pulldown');
    expect(warmRows(d, 'lat-pulldown' as SlotId)).toHaveLength(0);
  });

  it('a swap keeps the first lift on its slot', () => {
    // Leg press is "Not here" today: chest press is the first lift, and a swap of it stays first.
    let d = patch(fresh(), 'leg-press', (x) => ({ ...x, skippedForSession: true }));
    d = auto(d);
    expect(firstLiftSlot(d)).toBe('chest-press');
    d = patch(d, 'chest-press', (x) => ({ ...x, exercise: 'db-bench', status: 'swap', sets: x.sets.filter((s) => !s.warmup) }));
    d = auto(d);
    expect(d.exercises['chest-press'].exercise).toBe('db-bench');
    expect(warmRows(d, 'chest-press')).toHaveLength(1);
  });

  it('a swap of a Start now pick before any tick ends the choice (as before): the day\'s order is first again', () => {
    let d = auto(startNow(fresh(), 'chest-press'));
    d = patch(d, 'chest-press', (x) => ({ ...x, exercise: 'db-bench', status: 'swap' }));
    d = auto(d);
    expect(firstLiftSlot(d)).toBe('leg-press');
    // Its untouched warm-up goes with it.
    expect(warmRows(d, 'chest-press')).toHaveLength(0);
  });

  it('the ramp comes and goes with the weight, while untouched', () => {
    let d = auto(withWeight(fresh(), 'leg-press', '30'));
    expect(warmRows(d, 'leg-press')).toHaveLength(1);
    d = auto(withWeight(d, 'leg-press', '100'));
    expect(warmRows(d, 'leg-press').map((s) => s.step ?? 1)).toEqual([1, 2]);
    expect(d.exercises['leg-press'].sets.map((s) => s.warmup)).toEqual([true, true, false]);
    d = auto(withWeight(d, 'leg-press', '30'));
    expect(warmRows(d, 'leg-press')).toHaveLength(1);
    // Ticked, it stays.
    d = auto(withWeight(d, 'leg-press', '100'));
    d = patch(d, 'leg-press', (x) => ({ ...x, sets: toggleSetDone(x.sets, 1, T) }));
    d = auto(withWeight(d, 'leg-press', '30'));
    expect(warmRows(d, 'leg-press')).toHaveLength(2);
  });

  it('syncWarmups returns the same draft when nothing changes', () => {
    const d = auto(fresh());
    expect(auto(d)).toBe(d);
  });
});

describe('Off', () => {
  afterEach(() => {
    Storage.removeItemSync(WARMUP_SETS_KEY);
    resetWarmupModeCache();
  });

  it('removes every warm-up row (one already ticked is a logged set and stays)', () => {
    const off = syncWarmups(fresh(), { mode: 'off' });
    for (const s of SLOTS as readonly SlotId[]) expect(warmRows(off, s)).toHaveLength(0);
    let d = auto(fresh());
    d = patch(d, 'seated-row', (x) => ({ ...x, sets: toggleSetDone(x.sets, 0, T) }));
    d = syncWarmups(d, { mode: 'off' });
    expect(warmRows(d, 'leg-press')).toHaveLength(0);
    expect(warmRows(d, 'seated-row')).toHaveLength(1);
  });

  it('a device preference: Auto by default, Off stored as "off"', () => {
    expect(warmupMode()).toBe('auto');
    setWarmupMode('off');
    expect(Storage.getItemSync(WARMUP_SETS_KEY)).toBe('off');
    resetWarmupModeCache();
    expect(warmupMode()).toBe('off');
  });
});

describe('saving: each warm-up its own weight; progression and PBs unaffected', () => {
  function day() {
    let d = auto(withWeight(fresh(), 'leg-press', '100'));
    const sets = d.exercises['leg-press'].sets;
    // Warm-up 1 adjusted in the sheet to 55 × 6; warm-up 2 left at its suggestion (75); Set 1 done.
    d = patch(d, 'leg-press', (x) => ({
      ...x,
      sets: toggleSetDone(
        toggleSetDone(x.sets.map((s, i) => (i === 0 ? { ...s, weight: 55, reps: 6, adjusted: true as const } : s)), 0, T),
        2,
        T + 60_000,
      ),
    }));
    expect(sets).toHaveLength(3);
    return d;
  }

  it('warm-ups carry their own weights, warmup: true, doneAt as any set; positions 0, 1, then the working sets', () => {
    const legs = toSessionInput(day(), T + 3_600_000).sets.filter((s) => s.exerciseId === 'leg-press');
    expect(legs.map((s) => [s.setIndex, s.warmup, s.weight, s.reps, s.done])).toEqual([
      [0, true, 55, 6, true],
      [1, true, 75, null, false],
      [2, false, 100, 10, true],
    ]);
    expect(legs[0].doneAt).toBeDefined();
    // One warm-up: today's positions (warm-up 0, Set 1 at 1).
    const rows = toSessionInput(auto(fresh()), T).sets.filter((s) => s.exerciseId === 'seated-row');
    expect(rows.map((s) => [s.setIndex, s.warmup])).toEqual([
      [0, true],
      [1, false],
    ]);
  });

  it('with plates, an unadjusted warm-up saves its loadable weight', () => {
    const setup: PlateSetup = { family: 'leg-press', base: 90, available: [45, 25], unit: 'lb', unitMismatch: false };
    const d = auto(withWeight(fresh(), 'leg-press', '300'), () => setup);
    const legs = toSessionInput(d, T, (s) => (s === 'leg-press' ? setup : null)).sets.filter((s) => s.exerciseId === 'leg-press' && s.warmup);
    expect(legs.map((s) => s.weight)).toEqual([140, 190]);
  });

  it('progression (last weight), the next-time hint\'s sets and PBs read the working sets only', () => {
    const db = createDb('memory');
    const input = toSessionInput(day(), T + 3_600_000);
    // A heavier warm-up than the working weight must never move anything.
    input.sets = input.sets.map((s) => (s.exerciseId === 'leg-press' && s.warmup ? { ...s, weight: 400, reps: 10, done: true } : s));
    const row = saveSession(db, input);
    const last = lastWeights(db)['leg-press'];
    expect(last.weight).toBe(100);
    expect(last.reps).toEqual([10]);
    const earlier = { clientId: 'e', startedAt: '2026-11-01T18:00:00.000Z', sequenceNo: 0, sets: [{ ...input.sets.find((s) => !s.warmup)!, weight: 100 }] };
    expect([...personalBests([earlier, row])].flatMap(([, v]) => [...v])).toEqual([]);
  });
});

describe('old drafts (before the ramp) still load', () => {
  it('a warm-up row with no weight shows and saves the suggestion worked out on load', () => {
    const d = fresh();
    const raw = JSON.parse(JSON.stringify(withWeight(d, 'leg-press', '90'))) as Record<string, unknown>;
    // As stored before: reps 10, no step, no weight.
    (raw.exercises as Record<string, SlotDraft>)['leg-press'].sets[0] = { setIndex: 0, warmup: true, reps: 10, done: false };
    const loaded = upgradeDraft(raw)!;
    expect(loaded).not.toBeNull();
    const synced = auto(loaded);
    expect(warmRows(synced, 'leg-press').map((s) => [s.step ?? 1, s.reps])).toEqual([
      [1, 10],
      [2, 4],
    ]);
    const legs = toSessionInput(synced, T).sets.filter((s) => s.exerciseId === 'leg-press' && s.warmup);
    expect(legs.map((s) => s.weight)).toEqual([45, 65]);
  });
});

describe('words', () => {
  it('spoken: "Warm-up 1, 45 pounds, 8 reps", units in words', () => {
    expect(warmupSpoken(1, 45, 8, 'lb')).toBe('Warm-up 1, 45 pounds, 8 reps');
    expect(warmupSpoken(2, 67.5, 4, 'kg')).toBe('Warm-up 2, 67.5 kilograms, 4 reps');
    expect(warmupSpoken(1, 0, 1, 'lb')).toBe('Warm-up 1, 1 rep');
    expect(warmupValueText(45, 8)).toBe('45 × 8');
    expect(warmupValueText(0, 8)).toBe('8 reps');
  });

  it('the new copy makes no injury claims', () => {
    const keys = (Object.keys(copy) as CopyKey[]).filter((k) => k.startsWith('warmups.') || k.startsWith('settings.warmups'));
    expect(keys.length).toBeGreaterThan(5);
    for (const k of keys) expect(copy[k]).not.toMatch(/injur|prevent|protect/i);
  });
});

describe('progression ignores warm-ups saved at setIndex 0 and 1 (PM)', () => {
  const set = (setIndex: number, o: Partial<WorkoutSet> = {}): WorkoutSet => ({
    exerciseId: 'leg-press',
    setIndex,
    warmup: false,
    weight: 100,
    unit: 'lb',
    reps: 12,
    done: true,
    ...o,
  });
  // Working sets at 2 and 3 hit the top of the range (12, 12): the shared hint says add weight.
  // The warm-ups at 0 and 1 are heavier and short: counted, they'd change the top and the reps.
  const WORKING = [set(2), set(3)];
  const WARMUPS = [set(0, { warmup: true, weight: 300, reps: 4 }), set(1, { warmup: true, weight: 250, reps: 3 })];
  const session = (clientId: string, seq: number, day: string, sets: WorkoutSet[]) => ({
    clientId,
    localDate: day,
    startedAt: `${day}T18:00:00.000Z`,
    endedAt: `${day}T18:50:00.000Z`,
    sequenceNo: seq,
    sets,
    cardio: [],
  });

  function outcome(sets: WorkoutSet[]) {
    const db = createDb('memory');
    const before = saveSession(db, session('a0000000-0000-4000-8000-000000000001', 1, '2026-11-20', [set(1, { weight: 95 })]));
    const row = saveSession(db, session('a0000000-0000-4000-8000-000000000002', 2, '2026-11-22', sets));
    const last = lastWeights(db)['leg-press'];
    return {
      top: [last.weight, last.reps],
      hint: hintFor(last, 'leg-press'),
      next: nextTimeLines(row, [before, row]).get('leg-press')?.text,
      pb: [...personalBests([before, row])].flatMap(([id, v]) => [...v].map((x) => `${id}:${x}`)),
    };
  }

  it('the app\'s last-session lookup, the shared progressionHint, the next-time hint and PBs: working sets only', () => {
    const withWarmups = outcome([...WARMUPS, ...WORKING]);
    expect(withWarmups).toEqual(outcome(WORKING));
    expect(withWarmups.top).toEqual([100, [12, 12]]);
    expect(withWarmups.hint).toMatchObject({ type: 'addWeight', nextWeight: 105 });
    expect(withWarmups.next).toBe('Next time: try 105 lb');
    // 100 × 12 beats 95 × 10 on the working sets; a 300 lb warm-up is never the best.
    expect(withWarmups.pb).toEqual(['a0000000-0000-4000-8000-000000000002:leg-press']);
  });
});

describe('the warm-up count is frozen once a working set of the lift is done (PM)', () => {
  it('no weight change or setting moves a row, so the saved setIndex values never shift', () => {
    let d = auto(withWeight(fresh(), 'leg-press', '100'));
    expect(warmRows(d, 'leg-press')).toHaveLength(2);
    // Set 1 done, both warm-ups skipped.
    d = patch(d, 'leg-press', (x) => ({ ...x, sets: toggleSetDone(x.sets, 2, T) }));
    const indexes = (x: GymDraft) =>
      toSessionInput(x, T)
        .sets.filter((s) => s.exerciseId === 'leg-press')
        .map((s) => [s.setIndex, s.warmup]);
    const saved = indexes(d);
    expect(saved).toEqual([
      [0, true],
      [1, true],
      [2, false],
    ]);
    // A lighter weight would drop the ramp, Off would drop both: neither does now.
    const lighter = auto(withWeight(d, 'leg-press', '30'));
    expect(lighter.exercises['leg-press'].sets).toBe(d.exercises['leg-press'].sets);
    expect(indexes(lighter)).toEqual(saved);
    const off = syncWarmups(d, { mode: 'off' });
    expect(off.exercises['leg-press'].sets).toBe(d.exercises['leg-press'].sets);
    expect(indexes(off)).toEqual(saved);
    // And a lift begun with one warm-up never gains the ramp.
    let e = auto(withWeight(fresh(), 'leg-press', '30'));
    e = patch(e, 'leg-press', (x) => ({ ...x, sets: toggleSetDone(x.sets, 1, T) }));
    e = auto(withWeight(e, 'leg-press', '100'));
    expect(warmRows(e, 'leg-press')).toHaveLength(1);
    expect(indexes(e)).toEqual([
      [0, true],
      [1, false],
    ]);
  });
});

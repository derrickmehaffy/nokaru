/**
 * (c) Start the gym day at the suggested weight: a new draft pre-fills the progression hint's
 * weight when it has one to change to (addWeight, backOff, reduceAssist), else last time's weight,
 * on the plate grid (#210, stepWeight). A readiness result that says start light never pre-fills
 * an increase. The card's hint is built from the same function, so the two agree.
 */
import Storage from 'expo-sqlite/kv-store';
import { SLOTS, type WeightUnit } from '@nokaru/shared';

import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { syncState } from '@/data/schema';
import { createGym } from '@/features/gyms/data';
import type { GymRow } from '@/features/gyms/schema';
import type { LastWeight } from '../data';
import { changeGym, createDraft, DRAFT_KEY, loadDraft, reselect, saveDraft, upgradeDraft } from '../draft';
import type { SlotId } from '../library';
import { spokenUnit, spokenWeight } from '../plan';
import { hintFor, raisesWeight, startWeight } from '../progress';
import { holdsIncrease, type Readiness } from '../readiness';
import { pickBusy, swapTo } from '../swap';

const UUID = '00000000-0000-4000-8000-000000000001';
const T = Date.parse('2026-11-29T18:00:00.000Z');
const NO_LAST_USED = Object.fromEntries(SLOTS.map((s) => [s, null])) as Record<SlotId, string | null>;

/** Last time for one variant: working sets of `weight` with these reps (and the top before it). */
function lw(
  exercise: string,
  weight: number,
  reps: number[],
  unit: WeightUnit = 'lb',
  previousTop: { weight: number; unit: WeightUnit } | null = null,
): LastWeight {
  return {
    weight,
    unit,
    reps,
    sequenceNo: 3,
    sets: reps.map((r, i) => ({ exerciseId: exercise, setIndex: i + 1, warmup: false, weight, unit, reps: r, done: true })),
    previousTop,
  };
}

let db: Db;
beforeEach(() => {
  setClock(() => T);
  db = createDb('memory');
  db.insert(syncState).values({ entity: 'gyms', pulledAt: '2026-11-29T11:00:00.000Z' }).run();
});
afterEach(() => {
  setClock(null);
  Storage.removeItemSync(DRAFT_KEY);
});

const draftAt = (gym: GymRow | null, last: Record<string, LastWeight>, holdIncrease?: boolean) =>
  createDraft({ clientId: UUID, sequenceNo: 4, localDate: '2026-11-29', now: T, gym, lastUsed: NO_LAST_USED, last, holdIncrease });

describe('startWeight: the vectors', () => {
  it.each([
    // [what, last, variant, hint type, start weight]
    ['addWeight: 12 on every set, + one step', lw('leg-press', 100, [12, 12]), 'leg-press', 'addWeight', 105],
    ['backOff: harder and under 8, back to the earlier weight', lw('leg-press', 110, [6, 7], 'lb', { weight: 100, unit: 'lb' }), 'leg-press', 'backOff', 100],
    ['reduceAssist: one step less help', lw('assisted-pullup', 30, [12, 12]), 'assisted-pullup', 'reduceAssist', 25],
    ['hold: not 12 on every set, same weight', lw('leg-press', 100, [12, 10]), 'leg-press', 'hold', 100],
    ['repsTo15: a step is over 10%, same weight', lw('chest-press', 40, [12]), 'chest-press', 'repsTo15', 40],
    ['bodyweight: never a weight change', lw('box-squat-bw', 0, [12, 12]), 'box-squat-bw', 'harder', 0],
    ['band: never a weight change', lw('band-row', 0, [12]), 'band-row', 'harder', 0],
    ['unassisted: no help left to take off, same help', lw('assisted-pullup', 5, [12, 12]), 'assisted-pullup', 'unassisted', 5],
    ['kg: + 2.5 kg', lw('leg-press', 40, [12, 12], 'kg'), 'leg-press', 'addWeight', 42.5],
    ['an off-grid weight + 5 lands on the grid (92 → 95, not 97)', lw('leg-press', 92, [12, 12]), 'leg-press', 'addWeight', 95],
    ['an off-grid kg weight + 2.5 lands on the grid (41 → 42.5)', lw('leg-press', 41, [12, 12], 'kg'), 'leg-press', 'addWeight', 42.5],
    ['an off-grid back-off goes to the grid on the lighter side (92 → 90)', lw('leg-press', 110, [5], 'lb', { weight: 92, unit: 'lb' }), 'leg-press', 'backOff', 90],
    ['an off-grid help takes one press off (32 → 30)', lw('assisted-pullup', 32, [12]), 'assisted-pullup', 'reduceAssist', 30],
    ['an assisted back-off goes to the grid on the more-help side (32 → 35)', lw('assisted-pullup', 20, [6], 'lb', { weight: 32, unit: 'lb' }), 'assisted-pullup', 'backOff', 35],
  ] as const)('%s', (_what, last, variant, type, weight) => {
    const hint = hintFor(last, variant);
    expect(hint.type).toBe(type);
    expect(startWeight(last, variant)).toEqual({ weight, unit: last.unit });
    // The field and the hint never disagree: the hint names the weight the field starts at.
    if ('nextWeight' in hint && (raisesWeight(hint) || hint.type === 'backOff')) expect(hint.nextWeight).toBe(weight);
  });

  it('first time: no weight (the field starts blank)', () => {
    expect(hintFor(undefined, 'leg-press').type).toBe('firstTime');
    expect(startWeight(undefined, 'leg-press')).toBeNull();
  });

  it('every suggested weight is on the grid (a multiple of 5 lb or 2.5 kg)', () => {
    for (const unit of ['lb', 'kg'] as const) {
      const step = unit === 'lb' ? 5 : 2.5;
      for (let w = 20; w <= 200; w += 0.5) {
        for (const reps of [[12, 12], [5]]) {
          const prev = reps.length === 1 ? { weight: w - 7, unit } : null;
          const s = startWeight(lw('leg-press', w, reps, unit, prev), 'leg-press')!;
          const h = hintFor(lw('leg-press', w, reps, unit, prev), 'leg-press');
          if (h.type === 'addWeight' || h.type === 'backOff') expect((s.weight / step) % 1).toBeCloseTo(0, 9);
        }
      }
    }
  });
});

describe('holdIncrease: a start-light readiness result never pre-fills an increase', () => {
  it('addWeight and reduceAssist keep last time; a back-off still goes down', () => {
    expect(startWeight(lw('leg-press', 100, [12, 12]), 'leg-press', true)).toEqual({ weight: 100, unit: 'lb' });
    expect(startWeight(lw('assisted-pullup', 30, [12, 12]), 'assisted-pullup', true)).toEqual({ weight: 30, unit: 'lb' });
    expect(startWeight(lw('leg-press', 110, [6], 'lb', { weight: 100, unit: 'lb' }), 'leg-press', true)).toEqual({ weight: 100, unit: 'lb' });
    expect(startWeight(lw('leg-press', 40, [12, 12], 'kg'), 'leg-press', true)).toEqual({ weight: 40, unit: 'kg' });
  });

  it.each<[string, Readiness | null, boolean]>([
    ['no result', null, false],
    ['start', { tier: 'start', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } }, false],
    ['start with the disease note', { tier: 'start', date: '2026-11-29', cleared: false, notes: { disease: true, joint: false } }, false],
    ['caution (a sore joint or an injury)', { tier: 'caution', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } }, true],
    ['refer with the joint note, cleared', { tier: 'refer', date: '2026-11-29', cleared: true, notes: { disease: false, joint: true } }, true],
    ['refer without it, cleared', { tier: 'refer', date: '2026-11-29', cleared: true, notes: { disease: false, joint: false } }, false],
    ['hold, cleared by a doctor', { tier: 'hold', date: '2026-11-29', cleared: true, notes: { disease: false, joint: false } }, true],
  ])('holdsIncrease: %s → %s', (_what, r, hold) => {
    expect(holdsIncrease(r)).toBe(hold);
  });
});

describe('createDraft pre-fills the suggestion', () => {
  const gym = (name: string, preset: 'big-box' | 'hotel' = 'big-box') => createGym(db, { name, preset });

  it('each slot from its own last sets: up, down, the same, and blank the first time', () => {
    const d = draftAt(gym('A'), {
      'leg-press': lw('leg-press', 100, [12, 12]),
      'chest-press': lw('chest-press', 70, [6], 'lb', { weight: 60, unit: 'lb' }),
      'seated-row': lw('seated-row', 80, [12, 9]),
      'lat-pulldown': lw('lat-pulldown', 41, [12, 12], 'kg'),
    });
    expect(d.exercises['leg-press']).toMatchObject({ weightText: '105', unit: 'lb' });
    expect(d.exercises['chest-press']).toMatchObject({ weightText: '60', unit: 'lb' });
    expect(d.exercises['seated-row']).toMatchObject({ weightText: '80', unit: 'lb' });
    expect(d.exercises['lat-pulldown']).toMatchObject({ weightText: '42.5', unit: 'kg' });
    expect(d.exercises['shoulder-press']).toMatchObject({ weightText: '', unit: 'lb' });
    expect(d.holdIncrease).toBeUndefined();
  });

  it("a swap variant starts from its own history, not the machine's", () => {
    // The hotel has no chest press machine: the slot is db-bench.
    const d = draftAt(gym('Hotel', 'hotel'), {
      'db-bench': lw('db-bench', 30, [12, 12], 'kg'),
      'chest-press': lw('chest-press', 90, [12, 12]),
    });
    expect(d.exercises['chest-press']).toMatchObject({ exercise: 'db-bench', weightText: '32.5', unit: 'kg' });
  });

  it('with holdIncrease: no increase anywhere, and the draft remembers it through a reload', () => {
    const d = draftAt(gym('A'), {
      'leg-press': lw('leg-press', 100, [12, 12]),
      'chest-press': lw('chest-press', 70, [6], 'lb', { weight: 60, unit: 'lb' }),
    }, true);
    expect(d.exercises['leg-press'].weightText).toBe('100');
    expect(d.exercises['chest-press'].weightText).toBe('60');
    expect(d.holdIncrease).toBe(true);
    saveDraft(d);
    expect(loadDraft()!.holdIncrease).toBe(true);
    expect(upgradeDraft({ ...d, holdIncrease: 'yes' })!.holdIncrease).toBeUndefined();
  });

  it('a swap, Busy and a re-pick mid-session use the same pre-fill, and keep holdIncrease', () => {
    const last = { 'leg-press': lw('leg-press', 100, [12, 12]), 'box-squat-bw': lw('box-squat-bw', 0, [10]), 'db-bench': lw('db-bench', 30, [12, 12], 'kg') };
    const d = draftAt(gym('A'), last);
    expect(swapTo(d, 'chest-press', 'db-bench', last).exercises['chest-press']).toMatchObject({ weightText: '32.5', unit: 'kg' });
    const held = draftAt(gym('A'), last, true);
    expect(swapTo(held, 'chest-press', 'db-bench', last).exercises['chest-press']).toMatchObject({ weightText: '30', unit: 'kg' });
    expect(pickBusy(held, 'chest-press', 'db-bench', last).exercises['chest-press']).toMatchObject({ weightText: '30', unit: 'kg' });
    // Back to the machine: its suggestion again (or last time, holding).
    const back = swapTo(swapTo(d, 'leg-press', 'box-squat-bw', last), 'leg-press', 'leg-press', last);
    expect(back.exercises['leg-press'].weightText).toBe('105');
    expect(swapTo(swapTo(held, 'leg-press', 'box-squat-bw', last), 'leg-press', 'leg-press', last).exercises['leg-press'].weightText).toBe('100');
    // A re-pick (Not here, busy) refills from the same rule: the slot's pick changed, so it starts fresh.
    const repicked = reselect({ ...d, exercises: { ...d.exercises, 'leg-press': { ...d.exercises['leg-press'], exercise: 'box-squat-bw' } } }, { last });
    expect(repicked.exercises['leg-press']).toMatchObject({ exercise: 'box-squat-bw' });
    const heldRepick = reselect({ ...held, busy: ['box-squat-bw'], exercises: { ...held.exercises, 'leg-press': { ...held.exercises['leg-press'], exercise: 'box-squat-bw' } } }, { last });
    expect(heldRepick.exercises['leg-press']).toMatchObject({ exercise: 'leg-press', weightText: '100' });
    const freeRepick = reselect({ ...d, busy: ['box-squat-bw'], exercises: { ...d.exercises, 'leg-press': { ...d.exercises['leg-press'], exercise: 'box-squat-bw' } } }, { last });
    expect(freeRepick.exercises['leg-press']).toMatchObject({ exercise: 'leg-press', weightText: '105' });
  });

  it('changeGym: an untouched suggestion follows the move; holding, last time follows', () => {
    const atA = { 'leg-press': lw('leg-press', 100, [12, 12]) };
    const atC = { 'leg-press': lw('leg-press', 60, [12, 12]) };
    const d = draftAt(gym('A'), atA);
    expect(changeGym(d, { gym: gym('C'), lastUsed: NO_LAST_USED, last: atC, prevLast: atA }).exercises['leg-press'].weightText).toBe('65');
    const held = draftAt(gym('A'), atA, true);
    expect(changeGym(held, { gym: gym('C'), lastUsed: NO_LAST_USED, last: atC, prevLast: atA }).exercises['leg-press'].weightText).toBe('60');
  });
});

describe('spoken units', () => {
  it('says pounds and kilograms, singular at 1', () => {
    expect(spokenUnit('lb')).toBe('pounds');
    expect(spokenUnit('kg')).toBe('kilograms');
    expect(spokenWeight(92.5, 'lb')).toBe('92.5 pounds');
    expect(spokenWeight(2.5, 'kg')).toBe('2.5 kilograms');
    expect(spokenWeight(1, 'kg')).toBe('1 kilogram');
    expect(spokenWeight(1, 'lb')).toBe('1 pound');
  });
});

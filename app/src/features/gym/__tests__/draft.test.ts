/**
 * Draft v2 (task G2; brief §3, §7): the gym's equipment frozen into the draft at start,
 * selectExercise per slot, skipped slots, the session payload, and loading drafts
 * (v1 from the phase 1 APK resumes as v2; an invalid draft is dropped, QA #54).
 */
import Storage from 'expo-sqlite/kv-store';
import { PRESETS, SLOTS, setsFor, weekOf } from '@nokaru/shared';
import * as shared from '@nokaru/shared';

import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { syncState } from '@/data/schema';
import { createGym, updateGym } from '@/features/gyms/data';
import type { GymRow } from '@/features/gyms/schema';
import { saveSession, type LastWeight } from '../data';
import {
  changeGym,
  createDraft,
  doneSetCount,
  DRAFT_KEY,
  loadDraft,
  openSessionGymRef,
  possibleSlots,
  reselect,
  saveDraft,
  setsLeft,
  toSessionInput,
  upgradeDraft,
  type GymDraft,
} from '../draft';
import type { SlotId } from '../library';
import V1_FIXTURE from './fixtures/draft-v1.json';

jest.mock('@nokaru/shared', () => {
  const actual = jest.requireActual<typeof import('@nokaru/shared')>('@nokaru/shared');
  return { ...actual, selectExercise: jest.fn(actual.selectExercise) };
});

const UUID = '00000000-0000-4000-8000-000000000001';
const NO_LAST_USED = Object.fromEntries(SLOTS.map((s) => [s, null])) as Record<SlotId, string | null>;
const T = Date.parse('2026-11-29T18:00:00.000Z');

let db: Db;
let clockMs: number;
beforeEach(() => {
  clockMs = T;
  setClock(() => clockMs);
  db = createDb('memory');
  db.insert(syncState).values({ entity: 'gyms', pulledAt: '2026-11-29T11:00:00.000Z' }).run();
  jest.mocked(shared.selectExercise).mockClear();
});
afterEach(() => {
  setClock(null);
  Storage.removeItemSync(DRAFT_KEY);
});

const draftAt = (gym: GymRow | null, over: Partial<Parameters<typeof createDraft>[0]> = {}) =>
  createDraft({ clientId: UUID, sequenceNo: 4, localDate: '2026-11-29', now: T, gym, lastUsed: NO_LAST_USED, last: {}, ...over });
const addGym = (name: string, preset: 'big-box' | 'hotel' | 'bodyweight') => createGym(db, { name, preset });
const tickAll = (d: GymDraft, slot: SlotId): GymDraft => ({
  ...d,
  exercises: { ...d.exercises, [slot]: { ...d.exercises[slot], sets: d.exercises[slot].sets.map((s) => ({ ...s, done: true })) } },
});

describe('createDraft: the frozen snapshot', () => {
  it("createDraft freezes the gym's equipment in the draft", () => {
    const hotel = addGym('Hotel', 'hotel');
    const d = draftAt(hotel);
    expect(d.v).toBe(2);
    expect(d.gymClientId).toBe(hotel.clientId);
    expect(d.equipment).toEqual(PRESETS.hotel);
    // A copy, not the row's object.
    expect(d.equipment).not.toBe(hotel.equipment);
    expect(d.busy).toEqual([]);
    expect(d.exercises['chest-press']).toMatchObject({ exercise: 'db-bench', status: 'swap' });
  });

  it("with no gym the draft uses PRESETS['big-box'] and saves gymId null", () => {
    const d = draftAt(null);
    expect(d.gymClientId).toBeNull();
    expect(d.equipment).toEqual(PRESETS['big-box']);
    for (const slot of SLOTS) expect(d.exercises[slot]).toMatchObject({ exercise: slot, status: 'main' });
    expect(toSessionInput(d, T + 60_000).gymId).toBeNull();
    const row = saveSession(db, toSessionInput(d, T + 60_000));
    expect(row.gymId).toBeNull();
  });

  it('each slot runs selectExercise with busy [] and lastUsed for this gym', () => {
    const big = addGym('Big', 'big-box');
    const lastUsed = { ...NO_LAST_USED, 'chest-press': 'db-bench', 'seated-row': 'band-row' };
    const d = draftAt(big, { lastUsed });
    const calls = jest.mocked(shared.selectExercise).mock.calls.map(([a]) => a);
    expect(calls).toHaveLength(SLOTS.length);
    for (const slot of SLOTS) {
      expect(calls).toContainEqual({ equipment: big.equipment, slot, busy: [], lastUsed: lastUsed[slot] });
    }
    // Last time's swap is kept while still possible; a choice the gym can't do isn't.
    expect(d.exercises['chest-press']).toMatchObject({ exercise: 'db-bench', status: 'lastUsed' });
    expect(d.exercises['seated-row']).toMatchObject({ exercise: 'seated-row', status: 'main' });
  });

  it('prefills a pick from its own history (the variant key)', () => {
    const hotel = addGym('Hotel', 'hotel');
    const last: Record<string, LastWeight> = {
      'db-bench': { weight: 20, unit: 'kg', reps: [10], sequenceNo: 3, sets: [], previousTop: null },
      'chest-press': { weight: 90, unit: 'lb', reps: [10], sequenceNo: 2, sets: [], previousTop: null },
    };
    const d = draftAt(hotel, { last });
    expect(d.exercises['chest-press']).toMatchObject({ exercise: 'db-bench', weightText: '20', unit: 'kg' });
  });

  it('editing the gym after start doesn\'t change the draft (frozen snapshot)', () => {
    const hotel = addGym('Hotel', 'hotel');
    saveDraft(draftAt(hotel));
    updateGym(db, hotel.clientId, { equipment: {} });
    const loaded = loadDraft()!;
    expect(loaded.equipment).toEqual(PRESETS.hotel);
    expect(loaded.exercises['seated-row']).toMatchObject({ exercise: 'db-row', status: 'swap' });
  });

  it('the draft survives a remount with gymClientId and the snapshot intact', () => {
    const body = addGym('Home', 'bodyweight');
    const d = tickAll(draftAt(body), 'leg-press');
    saveDraft(d);
    expect(loadDraft()).toEqual(d);
    expect(openSessionGymRef()).toBe(body.clientId);
  });
});

describe('skipped slots and the payload', () => {
  it('a swap logs exerciseId = slot and swapId = exercise; the main logs no swapId', () => {
    const hotel = addGym('Hotel', 'hotel');
    let d = draftAt(hotel);
    d = { ...d, exercises: { ...d.exercises, 'leg-press': { ...d.exercises['leg-press'], exercise: 'leg-press', status: 'main' } } };
    d = tickAll(tickAll(d, 'leg-press'), 'chest-press');
    const sets = toSessionInput(d, T + 60_000).sets;
    const chest = sets.filter((s) => s.exerciseId === 'chest-press');
    expect(chest.length).toBeGreaterThan(0);
    for (const s of chest) expect(s.swapId).toBe('db-bench');
    for (const s of sets.filter((x) => x.exerciseId === 'leg-press')) expect(s).not.toHaveProperty('swapId');
    expect(sets.every((s) => (SLOTS as readonly string[]).includes(s.exerciseId))).toBe(true);
  });

  it("a swap's set count follows its slot (setsFor)", () => {
    const hotel = addGym('Hotel', 'hotel');
    for (const seq of [1, 4]) {
      const d = draftAt(hotel, { sequenceNo: seq });
      const { planWeek } = weekOf(seq);
      for (const slot of SLOTS) {
        const working = d.exercises[slot].sets.filter((s) => !s.warmup).length;
        expect([slot, working]).toEqual([slot, setsFor({ planWeek, exercise: slot, lighterWeek: false }).requiredSets]);
      }
    }
    // The shoulder press stays at 2 from week 2, swapped or not.
    expect(draftAt(hotel, { sequenceNo: 4 }).exercises['shoulder-press'].sets.filter((s) => !s.warmup)).toHaveLength(2);
  });

  it('a skipped slot has no sets in the payload', () => {
    const body = addGym('Home', 'bodyweight');
    const d = draftAt(body);
    expect(d.exercises['seated-row']).toMatchObject({ exercise: null, status: 'skip', sets: [] });
    expect(possibleSlots(d)).toEqual(['leg-press', 'chest-press', 'seated-leg-curl']);
    const all = tickAll(tickAll(tickAll(d, 'leg-press'), 'chest-press'), 'seated-leg-curl');
    const input = toSessionInput(all, T + 60_000);
    expect(new Set(input.sets.map((s) => s.exerciseId))).toEqual(new Set(['leg-press', 'chest-press', 'seated-leg-curl']));
    // A slot skipped for this session ("Not here", H1) is left out too, sets and all.
    const notHere = { ...all, exercises: { ...all.exercises, 'chest-press': { ...all.exercises['chest-press'], skippedForSession: true } } };
    expect(toSessionInput(notHere, T + 60_000).sets.some((s) => s.exerciseId === 'chest-press')).toBe(false);
    expect(possibleSlots(notHere)).toEqual(['leg-press', 'seated-leg-curl']);
  });

  it('setsLeft ignores skipped slots', () => {
    const body = addGym('Home', 'bodyweight');
    const d = draftAt(body, { sequenceNo: 1 });
    // Week 1: one working set in each of the 3 possible slots.
    expect(setsLeft(d)).toBe(3);
    const done = tickAll(tickAll(tickAll(d, 'leg-press'), 'chest-press'), 'seated-leg-curl');
    expect(setsLeft(done)).toBe(0);
    expect(doneSetCount(done)).toBe(3);
    const notHere = { ...d, exercises: { ...d.exercises, 'chest-press': { ...d.exercises['chest-press'], skippedForSession: true } } };
    expect(setsLeft(notHere)).toBe(2);
  });

  it('the session payload carries gymId and no equipment snapshot', () => {
    const hotel = addGym('Hotel', 'hotel');
    const input = toSessionInput(tickAll(draftAt(hotel), 'leg-press'), T + 60_000);
    expect(input.gymId).toBe(hotel.clientId);
    expect(input).not.toHaveProperty('equipment');
    expect(input).not.toHaveProperty('busy');
    expect(JSON.stringify(input)).not.toContain('maxLb');
    const row = saveSession(db, input);
    expect(row.gymId).toBe(hotel.clientId);
  });
});

describe('reselect', () => {
  it('re-runs selectExercise from the snapshot; a logged slot always stays', () => {
    const big = addGym('Big', 'big-box');
    let d = tickAll(draftAt(big), 'leg-press');
    d = { ...d, equipment: PRESETS.bodyweight };
    const partial = reselect(d);
    expect(partial.exercises['leg-press']).toEqual(d.exercises['leg-press']);
    expect(partial.exercises['chest-press']).toMatchObject({ exercise: 'incline-pushup', status: 'swap', weightText: '' });
    expect(partial.exercises['seated-row']).toMatchObject({ exercise: null, status: 'skip', sets: [] });
  });

  it('keeps a slot whose pick is unchanged, and leaves busy and skipped-for-session slots to their rule', () => {
    const big = addGym('Big', 'big-box');
    const d = draftAt(big);
    expect(reselect(d)).toEqual(d);
    const busy = reselect({ ...d, busy: ['chest-press'] });
    expect(busy.exercises['chest-press']).toMatchObject({ exercise: 'db-bench', status: 'swap' });
    const notHere = { ...d, exercises: { ...d.exercises, 'seated-row': { ...d.exercises['seated-row'], skippedForSession: true } } };
    expect(reselect(notHere).exercises['seated-row']).toEqual(notHere.exercises['seated-row']);
  });
});

describe('loading a draft', () => {
  function stored(over: Record<string, unknown>): void {
    Storage.setItemSync(DRAFT_KEY, JSON.stringify({ ...draftAt(null), ...over }));
  }

  it('loads a valid draft', () => {
    stored({ sequenceNo: 3 });
    expect(loadDraft()?.sequenceNo).toBe(3);
  });

  it.each([0, -1, 1.5, '2', null, Infinity])('drops a draft whose sequenceNo is %p', (seq) => {
    stored({ sequenceNo: seq });
    expect(loadDraft()).toBeNull();
  });

  it('drops a draft whose sequenceNo is NaN (stored as null by JSON) or missing', () => {
    const { sequenceNo: _omit, ...rest } = draftAt(null);
    void _omit;
    Storage.setItemSync(DRAFT_KEY, JSON.stringify(rest));
    expect(loadDraft()).toBeNull();
    stored({ sequenceNo: NaN });
    expect(loadDraft()).toBeNull();
  });

  it.each([
    ['no exercises', { exercises: undefined }],
    ['a slot with no sets', { exercises: { ...draftAt(null).exercises, 'leg-press': { weightText: '' } } }],
    ['no clientId', { clientId: 7 }],
    ['an unknown version', { v: 3 }],
    ['a gymClientId that is not a string', { gymClientId: 5 }],
  ])('drops an invalid draft: %s', (_name, over) => {
    stored(over);
    expect(loadDraft()).toBeNull();
  });

  it('drops a draft that is not JSON', () => {
    Storage.setItemSync(DRAFT_KEY, '{nope');
    expect(loadDraft()).toBeNull();
    expect(upgradeDraft(null)).toBeNull();
    expect(upgradeDraft('x')).toBeNull();
  });

  it('a v1 draft resumes as v2 at no gym with big-box equipment and keeps its sets', () => {
    // A draft as the phase 1 APK stored it, mid-session: a swap, ticked sets, a rest running.
    const v1 = V1_FIXTURE as unknown as Record<string, unknown> & { exercises: Record<string, { sets: unknown[] }> };
    Storage.setItemSync(DRAFT_KEY, JSON.stringify(v1));
    const d = loadDraft()!;
    expect(d).not.toBeNull();
    expect(d).toMatchObject({
      v: 2,
      clientId: v1.clientId,
      sequenceNo: 4,
      localDate: '2026-11-30',
      startedAt: v1.startedAt,
      gymClientId: null,
      busy: [],
      warmup: v1.warmup,
      finisher: v1.finisher,
      rest: v1.rest,
    });
    expect(d.equipment).toEqual(PRESETS['big-box']);
    for (const slot of SLOTS) expect(d.exercises[slot].sets).toEqual(v1.exercises[slot].sets);
    expect(d.exercises['leg-press']).toMatchObject({ exercise: 'leg-press', status: 'main', weightText: '92.5', unit: 'lb' });
    expect(d.exercises['chest-press']).toMatchObject({ exercise: 'db-bench', status: 'swap', weightText: '20', unit: 'kg' });
    expect(d.exercises['chest-press']).not.toHaveProperty('swapId');
    expect(openSessionGymRef()).toBeNull();

    // It counts and saves exactly as phase 1 would have.
    expect(setsLeft(d)).toBe(10);
    expect(doneSetCount(d)).toBe(2);
    const input = toSessionInput(d, Date.parse('2026-11-30T17:40:00Z'));
    expect(input.gymId).toBeNull();
    expect(input.sets.filter((s) => s.exerciseId === 'chest-press').every((s) => s.swapId === 'db-bench')).toBe(true);
    expect(input.sets.filter((s) => s.done)).toHaveLength(3);
    expect(() => saveSession(db, input)).not.toThrow();
  });

  it('a v1 draft missing a slot gets that slot fresh; a v1 swap the library lacks is the machine', () => {
    const v1 = JSON.parse(JSON.stringify(V1_FIXTURE)) as { exercises: Record<string, Record<string, unknown>> };
    delete v1.exercises['shoulder-press'];
    v1.exercises['seated-row'].swapId = 'rowing-machine-9000';
    Storage.setItemSync(DRAFT_KEY, JSON.stringify(v1));
    const d = loadDraft()!;
    expect(d.exercises['shoulder-press']).toMatchObject({ exercise: 'shoulder-press', status: 'main' });
    expect(d.exercises['shoulder-press'].sets.filter((s) => !s.warmup)).toHaveLength(2);
    expect(d.exercises['seated-row']).toMatchObject({ exercise: 'seated-row', status: 'main' });
  });
});

describe('changeGym and the weight pre-fill (QA: pre-fill follows "Last time")', () => {
  const lw = (weight: number): LastWeight => ({
    weight,
    unit: 'lb',
    reps: [12],
    sequenceNo: 1,
    sets: [{ exerciseId: 'leg-press', setIndex: 1, warmup: false, weight, unit: 'lb', reps: 12, done: true }],
    previousTop: null,
  });
  const atA = { 'leg-press': lw(100) };
  const atC = { 'leg-press': lw(60) };

  it("an untouched pre-fill is re-filled from the new gym's last sets", () => {
    // 12 on every set: the pre-fill is the suggestion, last time + 5 lb.
    const d = draftAt(addGym('A', 'big-box'), { last: atA });
    expect(d.exercises['leg-press'].weightText).toBe('105');
    const next = changeGym(d, { gym: addGym('C', 'big-box'), lastUsed: NO_LAST_USED, last: atC, prevLast: atA });
    expect(next.exercises['leg-press']).toMatchObject({ exercise: 'leg-press', weightText: '65', unit: 'lb' });
  });

  it('a typed weight is kept', () => {
    const d = draftAt(addGym('A', 'big-box'), { last: atA });
    const typed = { ...d, exercises: { ...d.exercises, 'leg-press': { ...d.exercises['leg-press'], weightText: '110' } } };
    const next = changeGym(typed, { gym: addGym('C', 'big-box'), lastUsed: NO_LAST_USED, last: atC, prevLast: atA });
    expect(next.exercises['leg-press'].weightText).toBe('110');
  });

  it('a blank pre-fill (no history at the old gym) takes the new one; none anywhere stays blank', () => {
    const d = draftAt(addGym('A', 'big-box'));
    const c = addGym('C', 'big-box');
    expect(changeGym(d, { gym: c, lastUsed: NO_LAST_USED, last: atC, prevLast: {} }).exercises['leg-press'].weightText).toBe('65');
    expect(changeGym(d, { gym: c, lastUsed: NO_LAST_USED, last: {}, prevLast: {} }).exercises['leg-press'].weightText).toBe('');
  });

  it('without prevLast every weight is kept (the old behaviour)', () => {
    const d = draftAt(addGym('A', 'big-box'), { last: atA });
    expect(changeGym(d, { gym: addGym('C', 'big-box'), lastUsed: NO_LAST_USED, last: atC }).exercises['leg-press'].weightText).toBe('105');
  });
});

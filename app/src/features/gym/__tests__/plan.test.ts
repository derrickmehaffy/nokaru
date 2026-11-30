import * as shared from '@nokaru/shared';
import { createDb } from '@/data/db';
import { nextSequenceNo, saveSession } from '../data';
import { createDraft, parseWeight, sanitizeWeightText } from '../draft';
import { SLOT_EXERCISES, type SlotId } from '../library';
import * as plan from '../plan';
import { formatClock, formatWeight, warmupWeight, weekLabel } from '../plan';
import { extendRest, newRest, remainingMs } from '../timer';

// Spy on the shared rules (same implementation) to pin that the app calls them.
jest.mock('@nokaru/shared', () => {
  const actual = jest.requireActual<typeof import('@nokaru/shared')>('@nokaru/shared');
  return { ...actual, weekOf: jest.fn(actual.weekOf), setsFor: jest.fn(actual.setsFor) };
});

describe('plan week and sets (shared weekOf and setsFor)', () => {
  const NO_LAST_USED = Object.fromEntries(shared.SLOTS.map((s) => [s, null])) as Record<SlotId, string | null>;
  const UUID = (n: number) => `c0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const draftFor = (sequenceNo: number) =>
    createDraft({ clientId: UUID(sequenceNo), sequenceNo, localDate: '2026-11-28', now: 0, gym: null, lastUsed: NO_LAST_USED, last: {} });
  const working = (d: ReturnType<typeof draftFor>, id: SlotId) => d.exercises[id].sets.filter((s) => !s.warmup);
  const warmups = (d: ReturnType<typeof draftFor>, id: SlotId) => d.exercises[id].sets.filter((s) => s.warmup);

  beforeEach(() => {
    jest.mocked(shared.weekOf).mockClear();
    jest.mocked(shared.setsFor).mockClear();
  });

  it('the local week and set rules are gone (one implementation: @nokaru/shared)', () => {
    for (const name of ['sequencePosition', 'planWeek', 'setPrescription', 'setPlan', 'MAX_WEEK']) {
      expect(plan).not.toHaveProperty(name);
    }
  });

  it('weekLabel(1) is "1" and weekLabel(4) is "2"', () => {
    expect(weekLabel(1)).toBe('1');
    expect(weekLabel(4)).toBe('2');
    expect(shared.weekOf).toHaveBeenCalledWith(4);
  });

  it('weekLabel shows "12+" past session 36', () => {
    expect(weekLabel(36)).toBe('12');
    expect(weekLabel(37)).toBe('12+');
    expect(weekLabel(200)).toBe('12+');
  });

  it('createDraft uses setsFor: week 1 gives 1 working set plus the warm-up set where the library has one', () => {
    const d = draftFor(1);
    for (const e of SLOT_EXERCISES) {
      expect(working(d, e.slot)).toHaveLength(1);
      expect(warmups(d, e.slot)).toHaveLength(e.warmupSet ? 1 : 0);
      expect(shared.setsFor).toHaveBeenCalledWith({ planWeek: 1, exercise: e.id, lighterWeek: false });
    }
    expect(SLOT_EXERCISES.some((e) => e.warmupSet)).toBe(true);
    expect(SLOT_EXERCISES.some((e) => !e.warmupSet)).toBe(true);
  });

  it('createDraft for session 4 gives 2 working sets, and the shoulder press 2 with no optional 3rd', () => {
    const d = draftFor(4);
    for (const e of SLOT_EXERCISES) expect(working(d, e.slot)).toHaveLength(2);
    expect(shared.setsFor).toHaveBeenCalledWith({ planWeek: 2, exercise: 'shoulder-press', lighterWeek: false });
    expect(shared.setsFor({ planWeek: 2, exercise: 'shoulder-press', lighterWeek: false })).toEqual({
      requiredSets: 2,
      optionalSets: 0,
      maxSets: 2,
    });
    expect(shared.setsFor({ planWeek: 2, exercise: 'leg-press', lighterWeek: false }).optionalSets).toBe(1);
  });

  it('saveSession derives planWeek with weekOf (session 37 saves planWeek 12)', () => {
    const db = createDb('memory');
    const row = saveSession(db, {
      clientId: UUID(37),
      localDate: '2026-11-28',
      startedAt: '2026-11-28T18:00:00.000Z',
      endedAt: '2026-11-28T18:50:00.000Z',
      sequenceNo: 37,
      sets: [{ exerciseId: 'leg-press', setIndex: 1, warmup: false, weight: 90, unit: 'lb', reps: 12, done: true }],
      cardio: [],
    });
    expect(row.planWeek).toBe(12);
    expect(shared.weekOf).toHaveBeenCalledWith(37);
  });

  it('nextSequenceNo on an empty db is 1, so weekOf never sees a number below 1', () => {
    const db = createDb('memory');
    const next = nextSequenceNo(db);
    expect(next).toBe(1);
    expect(() => shared.weekOf(next)).not.toThrow();
    expect(() => shared.weekOf(0)).toThrow(RangeError);
  });
});

describe('weights', () => {
  it('formats a weight exactly as typed, never through kg', () => {
    expect(formatWeight(92.5)).toBe('92.5');
    expect(formatWeight(95)).toBe('95');
  });

  it('warm-up set is about half, on the stepper increment', () => {
    expect(warmupWeight(95, 'lb')).toBe(45);
    expect(warmupWeight(40, 'kg')).toBe(20);
  });

  it('sanitizes typed weight so displayed equals saved', () => {
    expect(sanitizeWeightText('92,5')).toEqual({ text: '92.5', capped: false });
    expect(sanitizeWeightText('92.555')).toEqual({ text: '92.55', capped: true });
    expect(sanitizeWeightText('2500')).toEqual({ text: '2000', capped: true });
    expect(sanitizeWeightText('1.2.3')).toEqual({ text: '1.23', capped: false });
    expect(parseWeight('92,5')).toBe(92.5);
  });
});

describe('rest timer maths', () => {
  it('remaining time comes from the end timestamp', () => {
    const r = newRest(1_000_000, 'Chest press');
    expect(r.endAt).toBe(1_090_000);
    expect(remainingMs(r.endAt, 1_000_000)).toBe(90_000);
    expect(remainingMs(r.endAt, 1_060_000)).toBe(30_000);
    expect(remainingMs(r.endAt, 2_000_000)).toBe(0);
    expect(formatClock(remainingMs(r.endAt, 1_000_500))).toBe('1:30');
  });

  it('+30 s extends from the end time', () => {
    const r = extendRest(newRest(0, 'x'), 10_000, 30);
    expect(r.endAt).toBe(120_000);
  });
});

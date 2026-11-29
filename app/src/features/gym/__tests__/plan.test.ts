import rawLibrary from '../library.json';
import { librarySchema } from '../library.schema';
import {
  exercises,
  formatClock,
  formatWeight,
  planWeek,
  setPlan,
  warmupWeight,
} from '../plan';
import { copy, stopSignKeys } from '../copy';
import { parseWeight, sanitizeWeightText } from '../draft';
import { extendRest, newRest, remainingMs } from '../timer';

describe('exercise library', () => {
  it('validates against the zod schema', () => {
    expect(librarySchema.safeParse(rawLibrary).success).toBe(true);
  });

  it('readiness describes our own check (Option C) and links the PAR-Q+ only as "learn more"', () => {
    const { readiness } = librarySchema.parse(rawLibrary);
    expect(readiness.tool).toMatch(/^Quick readiness check/);
    expect(readiness.tool).toMatch(/Not the PAR-Q\+/);
    expect(readiness.learnMore).toBe('https://eparmedx.com');
  });

  it('learnMore is optional', () => {
    const lib = structuredClone(rawLibrary) as { readiness: Record<string, unknown> };
    delete lib.readiness.learnMore;
    expect(librarySchema.safeParse(lib).success).toBe(true);
  });

  it('has the 6 machines in program order', () => {
    expect(exercises.map((e) => e.id)).toEqual([
      'leg-press',
      'chest-press',
      'seated-row',
      'lat-pulldown',
      'seated-leg-curl',
      'shoulder-press',
    ]);
  });

  it('maps every library stop-sign id to copy', () => {
    const ids = new Set(exercises.flatMap((e) => e.stopSigns));
    for (const id of ids) expect(stopSignKeys[id]?.length).toBeGreaterThan(0);
  });

  it('copy is calm: no exclamation marks', () => {
    for (const v of Object.values(copy)) expect(v).not.toMatch(/!/);
  });
});

describe('planWeek', () => {
  it.each([
    [1, 1],
    [3, 1],
    [4, 2],
    [6, 2],
    [7, 3],
    [34, 12],
    [36, 12],
    [37, 12],
    [200, 12],
  ])('session %i is week %i', (seq, week) => {
    expect(planWeek(seq)).toBe(week);
  });
});

describe('set counts', () => {
  const legPress = exercises[0];
  const shoulder = exercises.find((e) => e.id === 'shoulder-press')!;

  it('week 1 is 1 set plus an optional 2nd', () => {
    expect(setPlan(1, legPress)).toMatchObject({ base: 1, optional: 1, rir: '3-4' });
  });

  it('later weeks are 2 sets plus an optional 3rd', () => {
    for (const w of [2, 3, 12]) {
      expect(setPlan(w, legPress)).toMatchObject({ base: 2, optional: 1, rir: '2-3' });
    }
  });

  it('shoulder press stays at 2', () => {
    expect(setPlan(5, shoulder)).toMatchObject({ base: 2, optional: 0 });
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

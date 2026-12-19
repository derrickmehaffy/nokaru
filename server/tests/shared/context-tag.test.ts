import fs from 'node:fs';
import path from 'node:path';

import {
  DAY_TAG_RECENT_DAYS,
  DAY_TAG_SINCE_DAYS,
  DAY_TAGS,
  DayTagInput,
  DEVICE_ONLY_DAY_TAGS,
  NEUTRAL_DAY_TAGS,
  SENSITIVE_DAY_TAGS,
  SYNCED_DAY_TAGS,
  WATER_SHIFT_TAGS,
  checkInDecision,
  contextTagFor,
} from '../../src/shared';

type Case<I> = { name: string; input: I; expected: unknown };

const vectors = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'checkin', 'context-tag-vectors.json'), 'utf8')) as {
  version: string;
  constants: { sinceDays: number; recentDays: number };
  contextTagFor: Case<Parameters<typeof contextTagFor>[0]>[];
  checkIn: Case<Parameters<typeof checkInDecision>[0]>[];
};

const rows = <I>(cases: Case<I>[]) => cases.map((c) => [c.name, c] as const);

describe('day tags (day-tags.md §1, §3)', () => {
  it('are the agreed set of 31 vectors (v1.0), with the contract constants', () => {
    expect(vectors.version).toBe('1.0');
    expect([vectors.contextTagFor.length, vectors.checkIn.length]).toEqual([20, 11]);
    expect(vectors.constants).toEqual({ sinceDays: DAY_TAG_SINCE_DAYS, recentDays: DAY_TAG_RECENT_DAYS });
  });

  it.each(rows(vectors.contextTagFor))('contextTagFor: %s', (_name, c) => {
    expect(contextTagFor(c.input)).toEqual(c.expected);
  });

  it.each(rows(vectors.checkIn))('checkInDecision: %s', (_name, c) => {
    expect(checkInDecision(c.input)).toEqual(c.expected);
  });

  it('the key groups: period is device-only, and every synced key is either neutral or sensitive', () => {
    expect(DEVICE_ONLY_DAY_TAGS).toEqual(['period']);
    expect([...SYNCED_DAY_TAGS].sort()).toEqual(DAY_TAGS.filter((t) => t !== 'period').sort());
    expect([...NEUTRAL_DAY_TAGS, ...SENSITIVE_DAY_TAGS].sort()).toEqual([...SYNCED_DAY_TAGS].sort());
    expect(NEUTRAL_DAY_TAGS.filter((t) => (SENSITIVE_DAY_TAGS as readonly string[]).includes(t))).toEqual([]);
    expect(Object.keys(WATER_SHIFT_TAGS).sort()).toEqual(['creatine', 'newMedicine', 'period', 'saltyMeal', 'travel']);
  });

  it('DayTagInput takes a synced key only: period, a free-text tag and an early date are refused', () => {
    const ok = { clientId: '0b8f3c1e-6a2d-4c3b-9f1e-2d5a7b9c0e11', localDate: '2026-12-01' };
    expect(DayTagInput.safeParse({ ...ok, tag: 'creatine' }).success).toBe(true);
    expect(DayTagInput.safeParse({ ...ok, tag: 'newMedicine' }).success).toBe(true);
    expect(DayTagInput.safeParse({ ...ok, tag: 'period' }).success).toBe(false);
    expect(DayTagInput.safeParse({ ...ok, tag: 'Creatine' }).success).toBe(false);
    expect(DayTagInput.safeParse({ ...ok, tag: 'creatine', localDate: '2009-12-31' }).success).toBe(false);
    // Unknown keys are dropped, as on every per-user type (sync.md): a note never reaches the row
    expect(DayTagInput.parse({ ...ok, tag: 'travel', note: 'x' })).toEqual({ ...ok, tag: 'travel' });
  });

  it('every older check-in caller is unchanged: no contextTag, no hold', () => {
    const slow = vectors.checkIn[0].input as Record<string, unknown>;
    const { contextTag: _t, ...older } = slow;
    expect(checkInDecision(older as never).noOfferReason).toBeNull();
  });
});

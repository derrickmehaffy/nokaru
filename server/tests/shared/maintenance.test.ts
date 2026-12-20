/**
 * Maintenance mode (docs/contracts/maintenance.md, #958): goalCheckInDecision by its vectors (the
 * app's tests read the same file), the constants, lose mode matching today's checkInDecision on every
 * existing case, the eating-disorder setting holding back cuts (#1049), and
 * computeTargets without the deficit in maintain.
 */
import fs from 'node:fs';
import path from 'node:path';

import { MAINTAIN_CONSTANTS, checkInDecision, goalCheckInDecision, type GoalCheckInInput } from '../../src/shared/checkin';
import { computeTargets } from '../../src/shared/targets';

const dir = path.join(__dirname, '..', 'fixtures', 'checkin');
const V = JSON.parse(fs.readFileSync(path.join(dir, 'maintenance-vectors.json'), 'utf8'));
const old = JSON.parse(fs.readFileSync(path.join(dir, 'checkin-vectors.json'), 'utf8'));
const inputOf = (over: object) => ({ ...V.base, ...over }) as GoalCheckInInput;

describe('goalCheckInDecision (vectors)', () => {
  it('MAINTAIN_CONSTANTS equals the vectors constants', () => expect(MAINTAIN_CONSTANTS).toEqual(V.constants));
  type Case = { name: string; over: object; expected: unknown };
  it.each((V.cases as Case[]).map((c) => [c.name, c] as [string, Case]))('%s', (_n, c) => {
    expect(goalCheckInDecision(inputOf(c.over))).toEqual(c.expected);
  });
  it('#1049: with the eating-disorder setting on, no case ever offers eating less or losing again; everything else is the same', () => {
    const cuts = (o: { kind: string }) => o.kind === 'decreaseKcal' || o.kind === 'restartLoss';
    type D = { offer: { key: string; options: Array<{ kind: string }> } | null; noOfferReason: string | null };
    for (const c of V.cases as Array<{ name: string; over: object; expected: D }>) {
      const got = goalCheckInDecision({ ...inputOf(c.over), eatingDisorderSafe: true } as GoalCheckInInput) as D;
      expect([c.name, got.offer?.key === 'offer.slow' || (got.offer?.options ?? []).some(cuts)]).toEqual([c.name, false]);
      const held = c.expected.offer?.key === 'offer.slow' || (c.expected.offer?.options ?? []).some(cuts);
      if (held) expect([c.name, got.offer, got.noOfferReason]).toEqual([c.name, null, 'eatingDisorderSafe']);
      // Where there was no offer anyway (above the band at the floor, in medication mode, or held by a
      // tag), the setting may name itself as the reason; nothing else may change
      else if (got.noOfferReason === 'eatingDisorderSafe' && c.expected.noOfferReason !== 'eatingDisorderSafe') expect([c.name, c.expected.offer, ['noOptionLeft', 'contextTag'].includes(c.expected.noOfferReason ?? '')]).toEqual([c.name, null, true]);
      else expect([c.name, got]).toEqual([c.name, c.expected]);
    }
  });

  it('#1049: today’s checkInDecision with the setting on never makes offer.slow, and reports noOptionLeft in its place', () => {
    for (const c of old.checkIn as Array<{ name: string; input: object; expected: { offer: unknown; noOfferReason: string | null } }>) {
      const got = checkInDecision({ ...(c.input as object), eatingDisorderSafe: true } as never);
      expect([c.name, got.offer]).toEqual([c.name, null]);
      if (c.expected.offer) expect([c.name, got.noOfferReason]).toEqual([c.name, 'noOptionLeft']);
      else expect([c.name, got.noOfferReason]).toEqual([c.name, c.expected.noOfferReason]);
    }
  });
});

describe('lose mode is today’s check-in', () => {
  it('on every existing case, goal lose with no previous trend decides as checkInDecision does', () => {
    for (const c of old.checkIn as Array<{ input: object }>) {
      expect(goalCheckInDecision({ ...(c.input as object), goal: 'lose', prevTrendKg: null } as GoalCheckInInput)).toEqual(checkInDecision(c.input as never));
    }
  });
  it('checkInDecision never answers a goal kind, key or reason, whatever extra fields it gets', () => {
    for (const c of V.cases as Array<{ over: object }>) {
      const d = checkInDecision(inputOf(c.over) as never);
      expect(d.offer === null || d.offer.key === 'offer.slow').toBe(true);
      expect(d.noOfferReason).not.toBe('steady');
    }
  });
});

describe('computeTargets (§2)', () => {
  const p = { formulaBasis: 'female' as const, birthDate: '1990-06-15', heightCm: 168, weightKg: 90, activityLevel: 'light' as const, goalWeightKg: 80 };
  it('maintain drops the deficit; protein is from the goal weight as before; the floor still holds', () => {
    const lose = computeTargets(p, '2026-12-20');
    const keep = computeTargets({ ...p, goal: 'maintain' }, '2026-12-20');
    expect(keep.calories - lose.calories).toBe(500);
    expect(keep.proteinG).toBe(lose.proteinG);
    expect(computeTargets({ ...p, goal: null }, '2026-12-20')).toEqual(lose);
    const small = { ...p, heightCm: 145, weightKg: 42, goalWeightKg: 42, birthDate: '1950-01-01' };
    expect(computeTargets({ ...small, goal: 'maintain' }, '2026-12-20').calories).toBeGreaterThanOrEqual(1200);
  });
});

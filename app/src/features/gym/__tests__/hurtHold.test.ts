/**
 * #994 part 2: after "Did anything hurt?" says yes, increases hold only on the lifts that work that
 * area. Fail safe: "other", a yes with no area, or an unknown lift holds. The hold never lowers a
 * weight, and readiness (every lift) wins over it. Synthetic data.
 */
import { eq } from 'drizzle-orm';
import { SLOTS } from '@nokaru/shared';

import { createMemoryDb } from '@/data/db.memory';
import type { LastWeight } from '../data';
import { saveSession } from '../data';
import { createDraft } from '../draft';
import { holdOf, holdsFor, hurtHoldOf, hurtHolds, latestHurtHold, parseHurtHold } from '../hurtHold';
import type { SlotId } from '../library';
import { hintLine, startWeight } from '../progress';
import { workoutSessions, type WorkoutSet } from '../schema';

const NO_LAST_USED = Object.fromEntries(SLOTS.map((s) => [s, null])) as Record<SlotId, string | null>;
const T = Date.parse('2026-12-22T18:00:00.000Z');
/** Last time at `weight` lb, 12 reps on both sets: the top of the range, so the plain hint adds a step. */
const top = (id: string, weight: number): LastWeight => ({
  weight,
  unit: 'lb',
  reps: [12, 12],
  sequenceNo: 3,
  previousTop: null,
  sets: [1, 2].map((setIndex) => ({ exerciseId: id, setIndex, warmup: false, weight, unit: 'lb' as const, reps: 12, done: true })),
});
const KNEE = { area: 'knee' as const };

describe('which lifts an area holds', () => {
  it('knee: leg press and leg curl; not the chest press or a curl', () => {
    expect(hurtHolds(KNEE, 'leg-press')).toBe(true);
    expect(hurtHolds(KNEE, 'seated-leg-curl')).toBe(true);
    expect(hurtHolds(KNEE, 'chest-press')).toBe(false);
    expect(hurtHolds(KNEE, 'cable-curl')).toBe(false);
  });

  it('shoulder: presses and pulls; not the leg press', () => {
    for (const id of ['chest-press', 'shoulder-press', 'lat-pulldown', 'seated-row']) expect([id, hurtHolds({ area: 'shoulder' }, id)]).toEqual([id, true]);
    expect(hurtHolds({ area: 'shoulder' }, 'leg-press')).toBe(false);
  });

  it('back: rows and the hip-loaded leg press; not a curl', () => {
    expect(hurtHolds({ area: 'back' }, 'seated-row')).toBe(true);
    expect(hurtHolds({ area: 'back' }, 'leg-press')).toBe(true);
    expect(hurtHolds({ area: 'back' }, 'cable-curl')).toBe(false);
  });

  it('fail safe: "other", a yes with no area, and a lift with no muscle map hold every lift', () => {
    for (const id of ['cable-curl', 'chest-press', 'leg-press']) {
      expect(hurtHolds({ area: 'other' }, id)).toBe(true);
      expect(hurtHolds({ area: null }, id)).toBe(true);
    }
    expect(hurtHolds(KNEE, 'not-a-library-lift')).toBe(true);
  });

  it('readiness holds every lift and wins over a hurt hold, so the two never unlock one', () => {
    expect(holdsFor(true, 'cable-curl')).toBe(true);
    expect(holdsFor(false, 'leg-press')).toBe(false);
    expect(holdsFor(undefined, 'leg-press')).toBe(false);
    expect(holdOf({ holdIncrease: true, hurtHold: KNEE })).toBe(true);
    expect(holdOf({ hurtHold: KNEE })).toEqual(KNEE);
    expect(holdOf({})).toBe(false);
  });
});

describe('the weight and the card', () => {
  it('a held lift stays at last time; an unheld one still goes up', () => {
    expect(startWeight(top('leg-press', 100), 'leg-press', KNEE)).toEqual({ weight: 100, unit: 'lb' });
    expect(startWeight(top('chest-press', 50), 'chest-press', KNEE)).toEqual({ weight: 55, unit: 'lb' });
    // No hold: the leg press goes up
    expect(startWeight(top('leg-press', 100), 'leg-press', false)).toEqual({ weight: 105, unit: 'lb' });
  });

  it('never lowers a weight: last time is the floor of a held lift', () => {
    const held = startWeight(top('leg-press', 100), 'leg-press', KNEE)!;
    expect(held.weight).toBeGreaterThanOrEqual(100);
  });

  it('the card says why with no advice, and never the area (shown and spoken alike; the PM on #1167)', () => {
    const line = 'Same as last time: you said something hurt';
    expect(hintLine({ last: top('leg-press', 100), variantId: 'leg-press', holdIncrease: KNEE })).toBe(line);
    expect(hintLine({ last: top('leg-press', 100), variantId: 'leg-press', holdIncrease: KNEE, spoken: true })).toBe(line);
    expect(hintLine({ last: top('cable-curl', 60), variantId: 'cable-curl', holdIncrease: { area: 'other' } })).toBe(line);
    for (const area of ['knee', 'back', 'shoulder'] as const) {
      expect(hintLine({ last: top('seated-row', 60), variantId: 'seated-row', holdIncrease: { area } }) ?? '').not.toMatch(/knee|back|shoulder/i);
    }
    // An unheld lift keeps its own line
    expect(hintLine({ last: top('chest-press', 50), variantId: 'chest-press', holdIncrease: KNEE })).not.toMatch(/hurt/);
    // Readiness keeps its own line
    expect(hintLine({ last: top('leg-press', 100), variantId: 'leg-press', holdIncrease: true })).toMatch(/readiness/);
  });

  it('a new draft holds only the knee lifts, and keeps the hold through a stored draft', () => {
    const last = { 'leg-press': top('leg-press', 100), 'chest-press': top('chest-press', 50) };
    const d = createDraft({ clientId: '00000000-0000-4000-8000-000000000001', sequenceNo: 4, localDate: '2026-12-22', now: T, gym: null, lastUsed: NO_LAST_USED, last, hurtHold: KNEE });
    expect(d.hurtHold).toEqual(KNEE);
    expect(d.exercises['leg-press' as SlotId].weightText).toBe('100');
    expect(d.exercises['chest-press' as SlotId].weightText).toBe('55');
    expect(parseHurtHold(JSON.parse(JSON.stringify(d.hurtHold)))).toEqual(KNEE);
    for (const bad of [{ area: 'elbow' }, { area: 1 }, 'knee', null, undefined]) expect(parseHurtHold(bad)).toBeUndefined();
    expect(parseHurtHold({ area: null })).toEqual({ area: null });
  });
});

it('no hurt wording reaches a notification, the lock-screen or Live Update card, or the widget', () => {
  const fs = jest.requireActual<typeof import('fs')>('fs');
  const path = jest.requireActual<typeof import('path')>('path');
  const files = ['restAlerts.tsx', 'restCountdown.ts', 'notify.ts', 'sessionCard.ts'].map((f) => path.join(__dirname, '..', f));
  for (const f of fs.readdirSync(path.join(__dirname, '../../widget'))) if (/\.tsx?$/.test(f)) files.push(path.join(__dirname, '../../widget', f));
  for (const f of files) {
    expect([path.basename(f), /hurt|somethingHurt|hintLine|todayHint/i.test(fs.readFileSync(f, 'utf8'))]).toEqual([path.basename(f), false]);
  }
});

describe('where the hold comes from', () => {
  const SET: WorkoutSet = { exerciseId: 'leg-press', setIndex: 1, warmup: false, weight: 90, unit: 'lb', reps: 10, done: true };
  const save = (db: ReturnType<typeof createMemoryDb>, n: number, endedAt: string | null = `2026-12-${10 + n}T18:50:00.000Z`) => {
    const clientId = `c0000000-0000-4000-8000-00000000000${n}`;
    saveSession(db, { clientId, localDate: `2026-12-${10 + n}`, startedAt: `2026-12-${10 + n}T18:00:00.000Z`, endedAt: endedAt ?? undefined, sequenceNo: n, sets: [SET], cardio: [] } as never);
    return clientId;
  };
  const answer = (db: ReturnType<typeof createMemoryDb>, id: string, hurt: unknown) => db.update(workoutSessions).set({ somethingHurt: hurt as never }).where(eq(workoutSessions.clientId, id)).run();

  it('the newest finished session with an answer; not asked keeps it; No ends it', () => {
    const db = createMemoryDb();
    expect(latestHurtHold(db)).toBeNull();
    const a = save(db, 1);
    answer(db, a, { answer: 'yes', area: 'knee', note: 'synthetic' });
    expect(latestHurtHold(db)).toEqual(KNEE);
    save(db, 2); // not asked
    expect(latestHurtHold(db)).toEqual(KNEE);
    const c = save(db, 3);
    answer(db, c, { answer: 'none' });
    expect(latestHurtHold(db)).toBeNull();
    const e = save(db, 4);
    answer(db, e, { answer: 'yes', area: null });
    expect(latestHurtHold(db)).toEqual({ area: null });
    // A deleted session's answer doesn't count
    db.update(workoutSessions).set({ deletedAt: '2026-12-20T00:00:00.000Z' }).where(eq(workoutSessions.clientId, e)).run();
    expect(latestHurtHold(db)).toBeNull();
  });

  it('hurtHoldOf: yes holds its area (none: other); no, or not asked, holds nothing', () => {
    expect(hurtHoldOf({ answer: 'yes', area: 'back' })).toEqual({ area: 'back' });
    expect(hurtHoldOf({ answer: 'yes' })).toEqual({ area: null });
    expect(hurtHoldOf({ answer: 'none' })).toBeNull();
    expect(hurtHoldOf(null)).toBeNull();
  });
});

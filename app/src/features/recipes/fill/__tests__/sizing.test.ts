/** "Fill what's left today": the sizing rule, by example and by property (fast-check). */
import * as fc from 'fast-check';

import { MAX_SERVINGS, sizePicks, totalsOf, type FillPick } from '../sizing';

const p = (key: string, kcal: number, proteinG: number): FillPick => ({ key, kcal, proteinG });
const servings = (picks: FillPick[], left: { calories: number; proteinG: number }) =>
  Object.fromEntries(sizePicks(picks, left).map((s) => [s.key, s.servings]));

describe('sizePicks by example', () => {
  it('protein first: the most protein per kcal grows until protein is met, then calories fill', () => {
    // Yogurt: 100 kcal / 17 g; granola: 200 kcal / 5 g; 600 kcal and 40 g left
    const picks = [p('granola', 200, 5), p('yogurt', 100, 17)];
    const s = servings(picks, { calories: 600, proteinG: 40 });
    const t = totalsOf(picks, s);
    expect(t.proteinG).toBeGreaterThanOrEqual(40);
    expect(t.kcal).toBeLessThanOrEqual(600);
    expect(s.yogurt).toBeGreaterThan(s.granola);
  });

  it('ties go to the order picked', () => {
    const s = servings([p('a', 100, 10), p('b', 100, 10)], { calories: 150, proteinG: 15 });
    expect(s).toEqual({ a: 1, b: 0.5 });
  });

  it('protein already met: only calories fill, round-robin', () => {
    const s = servings([p('a', 100, 10), p('b', 100, 0)], { calories: 300, proteinG: 0 });
    expect(s).toEqual({ a: 1.5, b: 1.5 });
  });

  it('a food with no protein only fills calories', () => {
    const s = servings([p('juice', 120, 0), p('eggs', 140, 12)], { calories: 500, proteinG: 30 });
    expect(s.eggs).toBeGreaterThan(s.juice);
  });

  it('a 0 kcal food is one serving, never scaled', () => {
    expect(servings([p('water', 0, 0), p('eggs', 140, 12)], { calories: 280, proteinG: 24 }).water).toBe(1);
  });

  it('never above the max servings', () => {
    expect(servings([p('celery', 10, 1)], { calories: 2000, proteinG: 200 }).celery).toBe(MAX_SERVINGS);
  });

  it('even ½ of everything over: the least protein per kcal show at 0, "No room today" (the PM)', () => {
    const r = sizePicks([p('cake', 400, 4), p('chicken', 200, 40), p('chips', 300, 3)], { calories: 150, proteinG: 30 });
    expect(r.map((x) => x.key)).toEqual(['cake', 'chicken', 'chips']);
    expect(r.find((x) => x.key === 'chicken')).toEqual({ key: 'chicken', servings: 0.5, noRoom: false });
    expect(r.filter((x) => x.noRoom).map((x) => x.key).sort()).toEqual(['cake', 'chips']);
  });

  it('nothing fits at all: every pick at 0, still shown', () => {
    const r = sizePicks([p('a', 500, 20), p('b', 400, 10)], { calories: 100, proteinG: 30 });
    expect(r).toEqual([
      { key: 'a', servings: 0, noRoom: true },
      { key: 'b', servings: 0, noRoom: true },
    ]);
  });
});

const pickArb = fc.record({
  key: fc.uuid(),
  kcal: fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 1500 })),
  proteinG: fc.oneof(fc.constant(0), fc.double({ min: 0, max: 120, noNaN: true })),
});
const leftArb = fc.record({ calories: fc.integer({ min: -500, max: 4000 }), proteinG: fc.double({ min: -50, max: 250, noNaN: true }) });

describe('sizePicks by property', () => {
  it('every pick is always shown, in the order picked (the PM: never silently)', () => {
    fc.assert(
      fc.property(fc.uniqueArray(pickArb, { minLength: 1, maxLength: 5, selector: (x) => x.key }), leftArb, (picks, left) => {
        expect(sizePicks(picks, left).map((s) => s.key)).toEqual(picks.map((x) => x.key));
      }),
    );
  });

  it('servings are 0 or ½ to the max in halves; a 0 kcal pick is 1; noRoom only at 0', () => {
    fc.assert(
      fc.property(fc.uniqueArray(pickArb, { minLength: 1, maxLength: 5, selector: (x) => x.key }), leftArb, (picks, left) => {
        for (const [i, s] of sizePicks(picks, left).entries()) {
          if (picks[i].kcal === 0) expect(s.servings).toBe(1);
          else expect(s.servings === 0 || (s.servings >= 0.5 && s.servings <= MAX_SERVINGS && Number.isInteger(s.servings * 2))).toBe(true);
          if (s.noRoom) expect(s.servings).toBe(0);
        }
      }),
    );
  });

  it('never over the calories left, and no pick could take one more step', () => {
    fc.assert(
      fc.property(fc.uniqueArray(pickArb, { minLength: 1, maxLength: 5, selector: (x) => x.key }), leftArb, (picks, left) => {
        const sized = sizePicks(picks, left);
        const kcal = sized.reduce((a, s, i) => a + picks[i].kcal * s.servings, 0);
        const room = Math.max(0, left.calories);
        expect(kcal).toBeLessThanOrEqual(room + 1e-6);
        for (const [i, s] of sized.entries()) {
          if (picks[i].kcal > 0 && s.servings > 0 && s.servings < MAX_SERVINGS) expect(kcal + picks[i].kcal * 0.5).toBeGreaterThan(room + 1e-6);
        }
      }),
    );
  });
});

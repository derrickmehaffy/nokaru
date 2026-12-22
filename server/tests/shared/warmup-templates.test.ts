/** warmup-templates.md §1: the shared schema the app and the server both parse with. */
import { EXERCISE_LIBRARY, MAX_WARMUP_TEMPLATES, WARMUP_TEMPLATE_SETS_MAX, WarmupTemplateInput, exerciseLoad, isWarmupTemplateLift } from '../../src/shared/gym';

const MAIN = (EXERCISE_LIBRARY.exercises as ReadonlyArray<{ id: string }>).map((e) => e.id).find(isWarmupTemplateLift)!;
const parse = (sets: unknown, over: Record<string, unknown> = {}) =>
  WarmupTemplateInput.safeParse({ clientId: '4b0c6f1e-2f4e-4d8a-9c3b-7a1e5d2f6c80', exerciseId: MAIN, sets, ...over });

describe('WarmupTemplateInput', () => {
  it('the constants', () => {
    expect([MAX_WARMUP_TEMPLATES, WARMUP_TEMPLATE_SETS_MAX]).toEqual([200, 2]);
  });

  it('takes 1–2 rising sets at the edges of the ranges', () => {
    expect(parse([{ pct: 20, reps: 1 }]).success).toBe(true);
    expect(parse([{ pct: 90, reps: 20 }, { pct: 95, reps: 1 }]).success).toBe(true);
  });

  it.each([
    ['empty', []],
    ['three', [{ pct: 40, reps: 5 }, { pct: 60, reps: 3 }, { pct: 80, reps: 1 }]],
    ['pct below', [{ pct: 15, reps: 5 }]],
    ['pct above', [{ pct: 100, reps: 5 }]],
    ['pct off-step', [{ pct: 52, reps: 5 }]],
    ['reps 0', [{ pct: 50, reps: 0 }]],
    ['reps 21', [{ pct: 50, reps: 21 }]],
    ['equal pct', [{ pct: 50, reps: 5 }, { pct: 50, reps: 5 }]],
    ['falling pct', [{ pct: 70, reps: 5 }, { pct: 40, reps: 3 }]],
    ['an extra key', [{ pct: 50, reps: 5, weight: 60 }]],
  ])('refuses %s', (_label, sets) => {
    expect(parse(sets).success).toBe(false);
  });

  it('takes external-load lifts only (QA 3 on #1183)', () => {
    expect(exerciseLoad(MAIN)).toBe('external');
    const ids = (EXERCISE_LIBRARY.catalog as ReadonlyArray<{ id: string }>).map((e) => e.id);
    for (const id of ['assisted-pullup', ...ids.filter((i) => exerciseLoad(i) !== 'external')]) expect(parse([{ pct: 50, reps: 5 }], { exerciseId: id }).success).toBe(false);
  });

  it('refuses a lift outside isPlanLift, a prototype name, and an extra top-level key', () => {
    expect(parse([{ pct: 50, reps: 5 }], { exerciseId: 'not-a-lift' }).success).toBe(false);
    expect(parse([{ pct: 50, reps: 5 }], { exerciseId: 'constructor' }).success).toBe(false);
    expect(parse([{ pct: 50, reps: 5 }], { note: 'x' }).success).toBe(false);
  });

  it('an update (partial) may leave sets out, and still checks them when sent', () => {
    const update = WarmupTemplateInput.partial();
    expect(update.safeParse({}).success).toBe(true);
    expect(update.safeParse({ sets: [{ pct: 70, reps: 5 }, { pct: 40, reps: 3 }] }).success).toBe(false);
  });
});

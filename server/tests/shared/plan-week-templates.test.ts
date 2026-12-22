/**
 * The templates' per-week reps and lighter-week loads (plan-week-values.md, #1003, with Research
 * 39's defaults): which lifts change reps by block, the blocks' shape, the loads, and every template
 * still a valid plan.
 */
import { randomUUID } from 'node:crypto';

import { PLAN_TEMPLATES, TEMPLATE_LIGHTER_LOAD_PCT, TEMPLATE_MAIN_LIFT_LIGHTER_PCT, TrainingPlanInput, exerciseLoad, repsInWeek } from '../../src/shared/gym';

const BLOCK_PLANS = ['full-body-strength-3', 'upper-lower-strength-4', 'push-pull-legs-6', 'upper-lower-ppl-5', 'strength-block-4', 'full-body-advanced-3'];
const byId = (id: string) => PLAN_TEMPLATES.find((t) => t.id === id)!;
const liftsOf = (id: string) => byId(id).plan.days.flatMap((d) => d.lifts);
const blocked = (id: string) => liftsOf(id).filter((l) => l.repsByWeek);

describe('template week values', () => {
  it('every template is still a valid plan', () => {
    for (const t of PLAN_TEMPLATES) {
      const parsed = TrainingPlanInput.safeParse({ clientId: randomUUID(), source: 'template', templateId: t.id, active: false, ...t.plan });
      expect([t.id, parsed.success ? [] : parsed.error.issues.map((i) => i.path.join('.'))]).toEqual([t.id, []]);
    }
  });

  it('only the six block plans change reps by week, and only their barbell main lifts', () => {
    for (const t of PLAN_TEMPLATES) expect([t.id, blocked(t.id).length > 0]).toEqual([t.id, BLOCK_PLANS.includes(t.id)]);
    for (const id of BLOCK_PLANS) for (const l of blocked(id)) expect([id, l.exerciseId.startsWith('barbell-'), exerciseLoad(l.exerciseId)]).toEqual([id, true, 'external']);
    expect(blocked('push-pull-legs-6').map((l) => l.exerciseId)).toEqual(['barbell-bench-press', 'barbell-back-squat']);
    expect(blocked('full-body-advanced-3').map((l) => l.exerciseId)).toEqual(['barbell-back-squat', 'barbell-deadlift']);
  });

  it('every block ends on the lift’s own range; lighter weeks keep the block they close', () => {
    for (const id of BLOCK_PLANS) {
      const t = byId(id);
      for (const l of blocked(id)) {
        const blocks = l.repsByWeek!;
        expect(blocks[0].fromWeek).toBe(1);
        expect(blocks[blocks.length - 1]).toMatchObject({ repMin: l.repMin, repMax: l.repMax });
        // A new block starts the week after a lighter week, never on one
        for (const b of blocks.slice(1)) expect(t.plan.lighterWeeks).toContain(b.fromWeek - 1);
      }
    }
  });

  it('pattern B is the own range +2 at each end before the first lighter week', () => {
    for (const id of BLOCK_PLANS.filter((x) => x !== 'strength-block-4')) {
      const first = byId(id).plan.lighterWeeks[0];
      for (const l of blocked(id)) expect([id, l.key, l.repsByWeek]).toEqual([id, l.key, [{ fromWeek: 1, repMin: l.repMin + 2, repMax: l.repMax + 2 }, { fromWeek: first + 1, repMin: l.repMin, repMax: l.repMax }]]);
    }
  });

  it('pattern C (strength-block-4): 5–8, 4–6, then 3–5', () => {
    const t = byId('strength-block-4');
    for (const l of blocked('strength-block-4')) {
      expect([1, 4, 5, 8, 9, 12].map((w) => repsInWeek(t.plan, l, w))).toEqual([
        { repMin: 5, repMax: 8 },
        { repMin: 5, repMax: 8 },
        { repMin: 4, repMax: 6 },
        { repMin: 4, repMax: 6 },
        { repMin: 3, repMax: 5 },
        { repMin: 3, repMax: 5 },
      ]);
    }
    expect(blocked('strength-block-4')).toHaveLength(4);
  });

  it('loads: 90% on every template with lighter weeks, none without; 85% on the block lifts only', () => {
    expect([TEMPLATE_LIGHTER_LOAD_PCT, TEMPLATE_MAIN_LIFT_LIGHTER_PCT]).toEqual([90, 85]);
    for (const t of PLAN_TEMPLATES) {
      expect([t.id, t.plan.lighterLoadPct ?? null]).toEqual([t.id, t.plan.lighterWeeks.length > 0 ? 90 : null]);
      for (const l of liftsOf(t.id)) expect([t.id, l.key, l.lighterLoadPct ?? null]).toEqual([t.id, l.key, l.repsByWeek ? 85 : null]);
    }
  });
});

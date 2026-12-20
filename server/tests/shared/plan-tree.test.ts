/**
 * plan-tree.md §5: the 20 templates with their tree metadata, the move-up rules and their wording.
 * Labels only (training-plans.md §7, Security on #884): nothing here relaxes a check on a plan.
 */
import { randomUUID } from 'node:crypto';

import { MOVE_UP, PLAN_TEMPLATES, TrainingPlanInput, catalogEntry, daysPerWeek, isPlanLift, moveUpLabel, needsRackSafeties, type MoveUpCriterion, type PlanTemplate } from '../../src/shared/gym';
import BEFORE from './fixtures/plan-templates-before-tree.json';

const LEVEL_RANK = { beginner: 0, intermediate: 1, advanced: 2, any: 3 } as const;
const byId = new Map(PLAN_TEMPLATES.map((t) => [t.id, t]));
const liftsOf = (t: PlanTemplate) => t.plan.days.flatMap((d) => d.lifts.map((l) => l.exerciseId));

describe('the templates (§3)', () => {
  it('20 in all, the built-in plan first, then by level; maintain-2 last', () => {
    expect(PLAN_TEMPLATES).toHaveLength(20);
    expect(PLAN_TEMPLATES[0].id).toBe('beginner-fatloss-machines');
    const ranks = PLAN_TEMPLATES.map((t) => LEVEL_RANK[t.level]);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    expect(PLAN_TEMPLATES.at(-1)!.id).toBe('maintain-2');
    expect(new Set(PLAN_TEMPLATES.map((t) => t.id)).size).toBe(20);
  });

  // #1003's week values (plan.lighterLoadPct, a lift's repsByWeek and lighterLoadPct) are added on top,
  // and checked in plan-week-templates.test.ts: the plans are compared without them
  const withoutWeekValues = (plan: PlanTemplate['plan']) => {
    const { lighterLoadPct: _pct, ...rest } = plan;
    return { ...rest, days: rest.days.map((d) => ({ ...d, lifts: d.lifts.map(({ repsByWeek: _reps, lighterLoadPct: _liftPct, ...l }) => l) })) };
  };
  it('the four on main are present with id, name, summary, equipment and plan unchanged (beside #1003’s week values)', () => {
    for (const before of BEFORE as Array<Record<string, unknown>>) {
      const now = byId.get(before.id as string);
      expect([before.id, now && { id: now.id, name: now.name, summary: now.summary, equipment: now.equipment, plan: withoutWeekValues(now.plan) }]).toEqual([before.id, before]);
    }
  });

  it('every template parses as a plan and uses library lifts only; none uses ab-wheel', () => {
    for (const t of PLAN_TEMPLATES) {
      const r = TrainingPlanInput.safeParse({ clientId: randomUUID(), ...t.plan, source: 'template', templateId: t.id, active: false });
      expect([t.id, r.success ? [] : r.error.issues.map((i) => i.path.join('.'))]).toEqual([t.id, []]);
      for (const id of liftsOf(t)) expect([t.id, id, isPlanLift(id)]).toEqual([t.id, id, true]);
      expect([t.id, liftsOf(t).includes('ab-wheel')]).toEqual([t.id, false]);
    }
  });

  it('the safety rule: no beginner template has a rack-safety lift or one with a tier note', () => {
    for (const t of PLAN_TEMPLATES.filter((p) => p.level === 'beginner')) {
      const gated = liftsOf(t).filter((id) => needsRackSafeties(id) || !!(catalogEntry(id) as { tierNote?: string } | undefined)?.tierNote);
      expect([t.id, gated]).toEqual([t.id, []]);
    }
  });

  it('every template has level, branch and next; branch and notFor parse; every advanced one has notFor', () => {
    const SPLITS = ['full-body', 'upper-lower', 'push-pull-legs', 'upper-lower-ppl', 'strength-block', 'maintenance'];
    const FOCUS = ['general', 'muscle', 'strength'];
    const GEAR = ['machines', 'barbell', 'dumbbells', 'home', 'mixed', 'full-gym'];
    for (const t of PLAN_TEMPLATES) {
      expect([t.id, Object.keys(LEVEL_RANK).includes(t.level), Array.isArray(t.next)]).toEqual([t.id, true, true]);
      expect([t.id, SPLITS.includes(t.branch.split), FOCUS.includes(t.branch.focus), GEAR.includes(t.branch.gear)]).toEqual([t.id, true, true, true]);
      expect([t.id, t.branch.minutes === undefined || t.branch.minutes === 30]).toEqual([t.id, true]);
      if (t.notFor !== undefined) expect([t.id, t.notFor.length <= 80]).toEqual([t.id, true]);
      // Advanced plans have the line, and only they do in v1 (QA 3's R1 on #901)
      expect([t.id, typeof t.notFor]).toEqual([t.id, t.level === 'advanced' ? 'string' : 'undefined']);
    }
    expect(PLAN_TEMPLATES.filter((t) => t.branch.minutes === 30).map((t) => t.id)).toEqual(['full-body-30-3', 'upper-lower-30-4']);
    expect(PLAN_TEMPLATES.filter((t) => t.level === 'any').map((t) => t.id)).toEqual(['maintain-2']);
  });

  it('next: every id exists, none names itself, each is the same level or one up (maintain-2 aside); only maintain-2 is empty', () => {
    for (const t of PLAN_TEMPLATES) {
      if (t.id === 'maintain-2') {
        expect(t.next).toEqual([]);
        continue;
      }
      expect([t.id, t.next.length > 0]).toEqual([t.id, true]);
      for (const n of t.next) {
        const target = byId.get(n);
        expect([t.id, n, !!target, n !== t.id]).toEqual([t.id, n, true, true]);
        if (n === 'maintain-2') continue;
        const step = LEVEL_RANK[target!.level] - LEVEL_RANK[t.level];
        expect([t.id, n, step === 0 || step === 1]).toEqual([t.id, n, true]);
      }
    }
  });

  it('daysPerWeek is the number of days, for every template', () => {
    for (const t of PLAN_TEMPLATES) expect([t.id, daysPerWeek(t)]).toEqual([t.id, t.plan.days.length]);
    expect(daysPerWeek(byId.get('full-body-dumbbells-3')!)).toBe(2);
  });

  it('the metadata isn’t copied: a plan sent with level, branch, next and notFor stores none of them', () => {
    // The plan schema drops unknown keys, and validate-input stores the parsed value, not the body
    const t = byId.get('upper-lower-4')!;
    const r = TrainingPlanInput.safeParse({ clientId: randomUUID(), ...t.plan, source: 'template', templateId: t.id, active: false, level: t.level, branch: t.branch, next: t.next, notFor: 'x' });
    expect(r.success).toBe(true);
    for (const key of ['level', 'branch', 'next', 'notFor']) expect([key, r.success && key in r.data]).toEqual([key, false]);
  });
});

describe('move-up rules and their wording (§4)', () => {
  it('MOVE_UP is §4’s table', () => {
    expect(MOVE_UP).toEqual({
      beginner: {
        to: 'intermediate',
        all: [
          { signal: 'trainingWeeks', op: '>=', value: 12 },
          { signal: 'plansDone', op: '>=', value: 1, level: 'beginner' },
          { signal: 'consistency', op: '>=', value: 0.75 },
        ],
        any: [
          { signal: 'stalledShare', op: '>=', value: 0.5 },
          { signal: 'trainingWeeks', op: '>=', value: 24 },
        ],
      },
      intermediate: {
        to: 'advanced',
        all: [
          { signal: 'trainingWeeks', op: '>=', value: 52 },
          { signal: 'plansDone', op: '>=', value: 2, level: 'intermediate', minConsistency: 0.8 },
        ],
        any: [
          { signal: 'medianRate', op: '<', value: 0.25 },
          { signal: 'stalledShare', op: '>=', value: 0.5 },
        ],
      },
    });
  });

  it('moveUpLabel gives §4’s wording for every criterion in the table', () => {
    const all: MoveUpCriterion[] = [...MOVE_UP.beginner.all, ...MOVE_UP.beginner.any, ...MOVE_UP.intermediate.all, ...MOVE_UP.intermediate.any];
    expect(all.map(moveUpLabel)).toEqual([
      'Trained for at least 12 weeks',
      'Finished a beginner plan',
      'Did at least 3 of every 4 planned sessions over the last 8 weeks',
      "Half or more of your main lifts haven't gone up over their last 4 sessions",
      'Trained for at least 24 weeks',
      'Trained for at least 52 weeks',
      'Finished 2 intermediate plans, each with at least 80% of sessions done',
      'Your main lifts went up less than one step every 4 weeks on your last intermediate plan',
      "Half or more of your main lifts haven't gone up over their last 4 sessions",
    ]);
    expect(moveUpLabel({ signal: 'consistency', op: '>=', value: 0.9 })).toBe('Did at least 90% of your planned sessions over the last 8 weeks');
  });
});

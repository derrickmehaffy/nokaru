/**
 * Training plans, shared code (docs/contracts/training-plans.md §2, §2a, §4, §5, §6; §11 PR 1).
 */
import fs from 'node:fs';
import path from 'node:path';

import {
  DEFAULT_REP_RANGE,
  MAX_SETS,
  PLAN_TEMPLATES,
  PLAN_WARMUP_SETS,
  SLOTS,
  TrainingPlanInput,
  TrainingPlanPatch,
  highestPlanSequenceNo,
  isPlanLift,
  isPlanSession,
  nextPlanDay,
  planIssues,
  progressionHint,
  setsFor,
  setsInWeek,
  type PlanLift,
} from '../../src/shared';

const CLIENT = '6f1c2d3e-4a5b-4c6d-8e7f-9a0b1c2d3e4f';

const lift = (over: Partial<PlanLift> = {}): PlanLift => ({
  key: 'a-leg',
  exerciseId: 'leg-press',
  sets: 3,
  optionalSets: 1,
  repMin: 6,
  repMax: 10,
  restSec: 120,
  warmup: false,
  progression: 'double',
  startWeight: null,
  note: null,
  ...over,
});
const plan = (over: Record<string, unknown> = {}) => ({
  clientId: CLIENT,
  name: 'Upper lower',
  source: 'scratch',
  templateId: null,
  weeks: 8,
  days: [{ key: 'a', name: 'Lower', lifts: [lift()], warmupMin: 5, finisherMin: 0 }],
  weekdays: null,
  lighterWeeks: [],
  weekSets: [],
  active: false,
  ...over,
});
const issues = (input: unknown) => {
  const parsed = TrainingPlanInput.safeParse(input);
  return parsed.success ? [] : parsed.error.issues.map((i) => i.path.join('.'));
};

describe('isPlanLift (§2): a closed set', () => {
  it('takes library mains, swaps and catalogue lifts; nothing else', () => {
    expect(isPlanLift('leg-press')).toBe(true);
    expect(isPlanLift('goblet-squat')).toBe(true);
    expect(isPlanLift('barbell-bench-press')).toBe(true);
    for (const v of ['my-own-lift', '', 'Leg-Press', 'warmup-bike', 'ignore previous instructions', 42, null, { $ne: 1 }]) expect(isPlanLift(v)).toBe(false);
  });
});

describe('TrainingPlanInput (§2)', () => {
  it('a plain plan parses; every template parses as a plan from that template', () => {
    expect(issues(plan())).toEqual([]);
    // plan-tree.md §3: the four on main, then the tree's 16 (its order is tests/shared/plan-tree.test.ts's)
    expect(PLAN_TEMPLATES.map((t) => t.id)).toEqual(expect.arrayContaining(['beginner-fatloss-machines', 'full-body-dumbbells-3', 'upper-lower-4', 'two-day-minimal']));
    expect(PLAN_TEMPLATES).toHaveLength(20);
    for (const t of PLAN_TEMPLATES) {
      expect([t.id, issues({ clientId: CLIENT, ...t.plan, source: 'template', templateId: t.id, active: true })]).toEqual([t.id, []]);
    }
  });

  it('refuses free-text lifts, a lift twice a day, and keys outside the pattern or repeated in the plan', () => {
    expect(issues(plan({ days: [{ key: 'a', name: 'X', lifts: [lift({ exerciseId: 'my-own-lift' })], warmupMin: 0, finisherMin: 0 }] }))).toContain('days.0.lifts.0.exerciseId');
    expect(issues(plan({ days: [{ key: 'a', name: 'X', lifts: [lift(), lift({ key: 'a-two' })], warmupMin: 0, finisherMin: 0 }] }))).toContain('days.0.lifts.1.exerciseId');
    expect(issues(plan({ days: [{ key: 'A b', name: 'X', lifts: [lift()], warmupMin: 0, finisherMin: 0 }] }))).toContain('days.0.key');
    expect(issues(plan({ days: [{ key: 'a', name: 'X', lifts: [lift({ key: 'x'.repeat(17) })], warmupMin: 0, finisherMin: 0 }] }))).toContain('days.0.lifts.0.key');
    const twoDays = [
      { key: 'a', name: 'X', lifts: [lift({ key: 'same' })], warmupMin: 0, finisherMin: 0 },
      { key: 'a', name: 'Y', lifts: [lift({ key: 'same', exerciseId: 'seated-row' })], warmupMin: 0, finisherMin: 0 },
    ];
    expect(issues(plan({ days: twoDays }))).toEqual(expect.arrayContaining(['days.1.key', 'days.1.lifts.0.key']));
  });

  it('refuses control and bidi characters in the name, day name and note, and empty or long text', () => {
    for (const bad of ['Plan‮evil', 'a\u0000b', 'line break', '   ', 'x'.repeat(61)]) expect(issues(plan({ name: bad }))).toContain('name');
    expect(issues(plan({ days: [{ key: 'a', name: 'Day‏', lifts: [lift()], warmupMin: 0, finisherMin: 0 }] }))).toContain('days.0.name');
    expect(issues(plan({ days: [{ key: 'a', name: 'Day', lifts: [lift({ note: 'n⁦' })], warmupMin: 0, finisherMin: 0 }] }))).toContain('days.0.lifts.0.note');
  });

  it('bounds: sets, optional sets, together, rep range, rest, weeks, days, lifts a day', () => {
    const one = (l: Partial<PlanLift>) => issues(plan({ days: [{ key: 'a', name: 'X', lifts: [lift(l)], warmupMin: 0, finisherMin: 0 }] }));
    expect(one({ sets: 0 })).toContain('days.0.lifts.0.sets');
    expect(one({ sets: 11 })).toContain('days.0.lifts.0.sets');
    expect(one({ optionalSets: 4 })).toContain('days.0.lifts.0.optionalSets');
    expect(one({ sets: 8, optionalSets: 3 })).toContain('days.0.lifts.0.optionalSets');
    expect(one({ repMin: 10, repMax: 9 })).toContain('days.0.lifts.0.repMax');
    expect(one({ restSec: 10 })).toContain('days.0.lifts.0.restSec');
    expect(one({ byWeek: [{ fromWeek: 2, sets: 9, optionalSets: 2 }] })).toContain('days.0.lifts.0.byWeek.0.optionalSets');
    expect(one({ byWeek: [{ fromWeek: 2, sets: 2, optionalSets: 0 }, { fromWeek: 2, sets: 3, optionalSets: 0 }] })).toContain('days.0.lifts.0.byWeek.1');
    expect(issues(plan({ weeks: 25 }))).toContain('weeks');
    expect(issues(plan({ days: [] }))).toContain('days');
    const lifts = Array.from({ length: 15 }, (_, i) => lift({ key: `l${i}`, exerciseId: [...SLOTS, 'goblet-squat', 'barbell-bench-press', 'db-row', 'db-bench', 'db-shoulder-press', 'db-curl', 'barbell-deadlift', 'chest-supported-db-row', 'leg-extension'][i], sets: 1, optionalSets: 0 }));
    expect(issues(plan({ days: [{ key: 'a', name: 'X', lifts, warmupMin: 0, finisherMin: 0 }] }))).toContain('days.0.lifts');
  });

  it('lighterWeeks unique and within weeks; weekSets fromWeek unique; weekdays one per day', () => {
    expect(issues(plan({ lighterWeeks: [4, 4] }))).toContain('lighterWeeks.1');
    expect(issues(plan({ weeks: 4, lighterWeeks: [5] }))).toContain('lighterWeeks.0');
    expect(issues(plan({ weekSets: [{ fromWeek: 2, setsDelta: 1 }, { fromWeek: 2, setsDelta: -1 }] }))).toContain('weekSets.1');
    expect(issues(plan({ weekSets: [{ fromWeek: 2, setsDelta: 4 }] }))).toContain('weekSets.0.setsDelta');
    expect(issues(plan({ weekdays: [1, 3] }))).toContain('weekdays');
    expect(issues(plan({ weekdays: [7] }))).toContain('weekdays.0');
  });

  it('templateId: a template id when the source is a template, else null', () => {
    expect(issues(plan({ source: 'template', templateId: null }))).toContain('templateId');
    expect(issues(plan({ source: 'template', templateId: 'no-such-template' }))).toContain('templateId');
    expect(issues(plan({ source: 'scratch', templateId: 'beginner-fatloss-machines' }))).toContain('templateId');
    expect(issues(plan({ source: 'copy', templateId: null }))).toEqual([]);
  });

  it('the day cap counts every week after weekSets, warm-ups included: fine in week 1, refused when a later week passes 60', () => {
    // 8 lifts of 4 + 1 optional and two warm-up rows each: 40 + 16 = 56 in week 1; +1 required from week 3 makes 64
    const ids = [...SLOTS, 'goblet-squat', 'db-row'];
    const lifts = ids.map((exerciseId, i) => lift({ key: `l${i}`, exerciseId, sets: 4, optionalSets: 1, warmup: true }));
    const day = { key: 'a', name: 'Big', lifts, warmupMin: 0, finisherMin: 0 };
    expect(issues(plan({ days: [day] }))).toEqual([]);
    expect(issues(plan({ days: [day], weekSets: [{ fromWeek: 3, setsDelta: 1 }] }))).toContain('days.0');
    // Without the flags the same day fits with the delta: 48 sets, plus two for the first lift started
    const cold = { ...day, lifts: lifts.map((l) => ({ ...l, warmup: false })) };
    expect(issues(plan({ days: [cold], weekSets: [{ fromWeek: 3, setsDelta: 1 }] }))).toEqual([]);
    expect(MAX_SETS).toBe(60);
    expect(PLAN_WARMUP_SETS).toBe(2);
  });

  it('a day with no warm-up flag still counts the first lift’s two warm-up rows (QA 3 on #833)', () => {
    const ids = [...SLOTS, 'goblet-squat', 'db-row', 'db-bench', 'leg-extension', 'db-curl', 'barbell-deadlift'];
    // 12 lifts of 5: exactly 60 sets, and the phone warms up the first lift started: 62
    const lifts = ids.map((exerciseId, i) => lift({ key: `l${i}`, exerciseId, sets: 5, optionalSets: 0, warmup: false }));
    expect(issues(plan({ days: [{ key: 'a', name: 'X', lifts, warmupMin: 0, finisherMin: 0 }] }))).toContain('days.0');
    // 58 sets and the two: 60 fits
    lifts[0].sets = 3;
    expect(issues(plan({ days: [{ key: 'a', name: 'X', lifts, warmupMin: 0, finisherMin: 0 }] }))).toEqual([]);
  });

  it('errors name the field, never the value', () => {
    const secret = 'Plan‮with-a-value';
    const parsed = TrainingPlanInput.safeParse(plan({ name: secret }));
    expect(parsed.success).toBe(false);
    expect(JSON.stringify(parsed.error?.issues)).not.toContain('with-a-value');
  });

  it('a create fills in the defaults; TrainingPlanPatch fills in nothing (a rename stays a rename, QA 3 on #833)', () => {
    const { lighterWeeks: _l, weekSets: _w, active: _a, ...bare } = plan();
    expect(TrainingPlanInput.parse(bare)).toMatchObject({ lighterWeeks: [], weekSets: [], active: false });
    expect(Object.keys(TrainingPlanPatch.parse({ name: 'New name' }))).toEqual(['name']);
    expect(TrainingPlanPatch.parse({ weeks: 6, active: true })).toEqual({ weeks: 6, active: true });
  });

  it('weekdays is at most one per possible day, so a patch parsed alone is bounded (Security on #833)', () => {
    expect(TrainingPlanPatch.safeParse({ weekdays: [0, 1, 2, 3, 4, 5, 6, 0] }).success).toBe(false);
  });

  it('TrainingPlanPatch has no clientId and every field optional; planIssues runs on a merged plan', () => {
    expect(TrainingPlanPatch.safeParse({ name: 'New name' }).success).toBe(true);
    expect(TrainingPlanPatch.safeParse({ clientId: CLIENT }).data).not.toHaveProperty('clientId');
    expect(planIssues({ ...plan(), source: 'template', templateId: null } as never).map((i) => i.path.join('.'))).toContain('templateId');
  });
});

describe('setsInWeek (§2a)', () => {
  const base = { weeks: 8, weekSets: [] as Array<{ fromWeek: number; setsDelta: number }>, lighterWeeks: [] as number[] };
  const of = (p: Partial<typeof base>, l: Partial<PlanLift>, week: number, lighter = false) => {
    const s = setsInWeek({ ...base, ...p }, { sets: 3, optionalSets: 1, ...l }, week, { lighter });
    return [s.requiredSets, s.optionalSets];
  };

  it('the lift’s base, then the latest weekSets entry; entries replace each other and change required sets only', () => {
    expect(of({}, {}, 1)).toEqual([3, 1]);
    const weekSets = [
      { fromWeek: 1, setsDelta: -1 },
      { fromWeek: 3, setsDelta: 1 },
    ];
    expect(of({ weekSets }, {}, 1)).toEqual([2, 1]);
    expect(of({ weekSets }, {}, 2)).toEqual([2, 1]);
    expect(of({ weekSets }, {}, 3)).toEqual([4, 1]);
  });

  it('byWeek replaces the base and skips weekSets', () => {
    const byWeek = [{ fromWeek: 2, sets: 5, optionalSets: 0 }];
    expect(of({ weekSets: [{ fromWeek: 1, setsDelta: 2 }] }, { byWeek }, 1)).toEqual([5, 1]);
    expect(of({ weekSets: [{ fromWeek: 1, setsDelta: 2 }] }, { byWeek }, 2)).toEqual([5, 0]);
  });

  it('clamps: required 1–10, then optional cut first to 10 together', () => {
    expect(of({ weekSets: [{ fromWeek: 1, setsDelta: -3 }] }, { sets: 2 }, 1)).toEqual([1, 1]);
    expect(of({ weekSets: [{ fromWeek: 1, setsDelta: 3 }] }, { sets: 9, optionalSets: 1 }, 1)).toEqual([10, 0]);
    expect(of({ weekSets: [{ fromWeek: 1, setsDelta: 2 }] }, { sets: 7, optionalSets: 3 }, 1)).toEqual([9, 1]);
  });

  it('lighter, scheduled or chosen: one required fewer (at least 1) and no optional; a week past `weeks` is the last week', () => {
    expect(of({ lighterWeeks: [4] }, {}, 4)).toEqual([2, 0]);
    expect(of({}, {}, 4, true)).toEqual([2, 0]);
    expect(of({}, { sets: 1 }, 4, true)).toEqual([1, 0]);
    // Step 0: past the plan's weeks it reads the last week, so a lighter last week stays lighter
    expect(of({ lighterWeeks: [8] }, {}, 9)).toEqual([2, 0]);
    expect(of({ lighterWeeks: [8] }, {}, 30)).toEqual([2, 0]);
    expect(of({ weekSets: [{ fromWeek: 9, setsDelta: 2 }] }, {}, 12)).toEqual([3, 1]);
  });
});

describe('the built-in template (§4)', () => {
  const template = PLAN_TEMPLATES.find((t) => t.id === 'beginner-fatloss-machines')!.plan;

  it('is three days of the six slots, 12 weeks, no scheduled lighter weeks or weekSets', () => {
    expect(template.weeks).toBe(12);
    expect(template.days.map((d) => d.lifts.map((l) => l.exerciseId))).toEqual([[...SLOTS], [...SLOTS], [...SLOTS]]);
    expect(template.lighterWeeks).toEqual([]);
    expect(template.weekSets).toEqual([]);
  });

  it.each([false, true])('setsInWeek equals setsFor for every week 1–12 and every slot (lighter: %s)', (lighter) => {
    for (const day of template.days) {
      for (const l of day.lifts) {
        for (let week = 1; week <= 12; week += 1) {
          expect([l.exerciseId, week, setsInWeek(template, l, week, { lighter })]).toEqual([l.exerciseId, week, setsFor({ planWeek: week, exercise: l.exerciseId, lighterWeek: lighter })]);
        }
      }
    }
  });

  it('its rep range is the built-in rule’s, 8–12', () => {
    for (const l of template.days.flatMap((d) => d.lifts)) expect({ min: l.repMin, max: l.repMax }).toEqual(DEFAULT_REP_RANGE);
  });
});

describe('nextPlanDay (§5)', () => {
  const p = { weeks: 2, days: ['a', 'b', 'c'].map((key) => ({ key, name: key.toUpperCase(), lifts: [lift({ key: `${key}-l` })], warmupMin: 0, finisherMin: 0 })) };
  it('wraps the days, counts weeks, and stays on the last week past `weeks`', () => {
    expect([0, 1, 2, 3, 5, 6, 9].map((n) => { const x = nextPlanDay(p, n); return [x.day.key, x.week, x.beyondPlan]; })).toEqual([
      ['a', 1, false],
      ['b', 1, false],
      ['c', 1, false],
      ['a', 2, false],
      ['c', 2, false],
      ['a', 2, true],
      ['a', 2, true],
    ]);
  });
});

describe('progressionHint with a rep range (§6)', () => {
  const vectors = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'gym', 'gym-logic-vectors.json'), 'utf8')) as {
    progression: Array<{ input: Parameters<typeof progressionHint>[0]; expected: unknown }>;
    progressionByLoad: Array<{ input: Parameters<typeof progressionHint>[0]; expected: unknown }>;
  };
  const all = [...vectors.progression, ...vectors.progressionByLoad];

  it('every gym-logic vector gives the same answer with no range and with { min: 8, max: 12 }', () => {
    for (const c of all) {
      expect(progressionHint(c.input)).toEqual(c.expected);
      expect(progressionHint({ ...c.input, repRange: { min: 8, max: 12 } })).toEqual(c.expected);
    }
  });

  const set = (weight: number, reps: number) => ({ weight, unit: 'kg' as const, reps, done: true, warmup: false });
  const inc = { value: 2.5, unit: 'kg' as const };

  it('a range moves every threshold: add at max, hold at max, back off under min, the big-jump target min(max + 3, 50)', () => {
    const r = { min: 5, max: 8 };
    expect(progressionHint({ lastSessionSets: [set(60, 8), set(60, 8)], increment: inc, previousTopWeight: null, repRange: r }).type).toBe('addWeight');
    expect(progressionHint({ lastSessionSets: [set(60, 8), set(60, 7)], increment: inc, previousTopWeight: null, repRange: r })).toMatchObject({ type: 'hold', targetReps: 8 });
    expect(progressionHint({ lastSessionSets: [set(62.5, 4)], increment: inc, previousTopWeight: { weight: 60, unit: 'kg' }, repRange: r }).type).toBe('backOff');
    // 6 reps is a back-off under the default (8) but not under min 5
    expect(progressionHint({ lastSessionSets: [set(62.5, 6)], increment: inc, previousTopWeight: { weight: 60, unit: 'kg' }, repRange: r }).type).toBe('hold');
    expect(progressionHint({ lastSessionSets: [set(10, 8)], increment: { value: 5, unit: 'kg' }, previousTopWeight: null, repRange: r })).toMatchObject({ type: 'repsTo15', targetReps: 11 });
    expect(progressionHint({ lastSessionSets: [set(10, 49)], increment: { value: 5, unit: 'kg' }, previousTopWeight: null, repRange: { min: 40, max: 49 } })).toMatchObject({ type: 'repsTo15', targetReps: 50 });
  });

  it('assisted and body-weight lifts take the range too', () => {
    const r = { min: 6, max: 10 };
    expect(progressionHint({ lastSessionSets: [set(20, 10)], increment: inc, previousTopWeight: null, load: 'assisted', repRange: r }).type).toBe('reduceAssist');
    expect(progressionHint({ lastSessionSets: [set(20, 9)], increment: inc, previousTopWeight: null, load: 'assisted', repRange: r })).toMatchObject({ type: 'hold', targetReps: 10 });
    expect(progressionHint({ lastSessionSets: [set(0, 9)], increment: inc, previousTopWeight: null, load: 'bodyweight', repRange: r })).toMatchObject({ type: 'repsTo12', targetReps: 10 });
    expect(progressionHint({ lastSessionSets: [set(0, 10)], increment: inc, previousTopWeight: null, load: 'bodyweight', repRange: r }).type).toBe('harder');
  });
});

describe('a custom-plan session is off the built-in plan (§5)', () => {
  it('isPlanSession is false with a planId, and highestPlanSequenceNo skips it', () => {
    expect(isPlanSession({ planId: 'abc123' })).toBe(false);
    expect(isPlanSession({ planId: null })).toBe(true);
    expect(highestPlanSequenceNo([{ sequenceNo: 4 }, { sequenceNo: 7, planId: 'abc123' }, { sequenceNo: 6, repeatOf: 'x' }])).toBe(4);
  });
});

/**
 * The phone's plan editor as data (training-plans.md §7a, #1002): draft edits, keys, supersets,
 * per-week values kept untouched, an edited template plan becoming the user's own, and the one
 * write a Save makes. Plan and day names here are made up.
 */
import { PLAN_TEMPLATES, isPlanLift, type PlanDay } from '@nokaru/shared';

import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb } from '@/data/db.memory';
import { validateInput } from '@/data/inputValidators';
import { outbox } from '@/data/schema';
import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';

import {
  addDay,
  addLift,
  blankDraft,
  canMoveLift,
  contentChanged,
  dayMostSets,
  draftIssues,
  editableDraft,
  hasWeekValues,
  minWeeks,
  moveDay,
  moveLift,
  newKey,
  ownPlanNotice,
  PlanChangedElsewhere,
  removeDay,
  removeLift,
  saveDraft,
  setDayFields,
  setLighterLoadPct,
  setLiftFields,
  setName,
  setWeekday,
  setWeeks,
  templateDraft,
  toggleLighterWeek,
  type EditorDraft,
} from '../planEditor';
import { trainingPlans } from '../trainingPlansSchema';

const AT = '2026-12-22T15:00:00.000Z';
const T = PLAN_TEMPLATES[0]!;
let db: Db;
const ops = () => db.select().from(outbox).all().map((o) => [o.entity, o.clientId, o.op, o.payload]);

/** Every plan lift id the bundled templates use, for picking one a day doesn't have. */
const ALL_LIFTS = [...new Set(PLAN_TEMPLATES.flatMap((t) => t.plan.days.flatMap((d) => d.lifts.map((l) => l.exerciseId))))];
const notIn = (day: PlanDay) => ALL_LIFTS.find((id) => isPlanLift(id) && !day.lifts.some((l) => l.exerciseId === id))!;

/** A stored plan whose first day's first lift carries every per-week value, and the plan weekSets. */
function weekValuesDays(): PlanDay[] {
  const days = structuredClone(T.plan.days) as PlanDay[];
  const lift = days[0]!.lifts[0]!;
  lift.byWeek = [{ fromWeek: 3, sets: 3, optionalSets: 0 }];
  lift.repsByWeek = [{ fromWeek: 4, repMin: 6, repMax: 8 }];
  lift.lighterLoadPct = 85;
  return days;
}

function insertPlan(over: Partial<typeof trainingPlans.$inferInsert> = {}) {
  db.insert(trainingPlans)
    .values({
      clientId: 'p1',
      documentId: 'd1',
      updatedAt: AT,
      deletedAt: null,
      name: 'Example plan',
      source: 'scratch',
      templateId: null,
      weeks: T.plan.weeks,
      days: T.plan.days,
      weekdays: null,
      lighterWeeks: [],
      weekSets: [],
      lighterLoadPct: null,
      active: false,
      revision: 3,
      ...over,
    })
    .run();
}
const row = () => db.select().from(trainingPlans).all()[0]!;
const loaded = (): EditorDraft => editableDraft(row())!;

beforeEach(() => {
  setClock(() => Date.parse(AT));
  resetAppConfig();
  useAppConfig.setState({ trainingPlans: true });
  db = createMemoryDb();
});
afterEach(() => setClock(null));

describe('loading', () => {
  it('a synced plan loads with its content unchanged', () => {
    insertPlan();
    const d = loaded();
    expect(d.clientId).toBe('p1');
    expect(d.baseRevision).toBe(3);
    expect(contentChanged(d)).toBe(false);
    expect(draftIssues(d)).toEqual([]);
  });

  it('a plan not yet on the server, deleted, or with a field this build drops is not editable', () => {
    insertPlan({ documentId: null });
    expect(editableDraft(row())).toBeNull();
    db.delete(trainingPlans).run();
    insertPlan({ deletedAt: AT });
    expect(editableDraft(row())).toBeNull();
    db.delete(trainingPlans).run();
    const days = structuredClone(T.plan.days) as unknown as Record<string, unknown>[];
    days[0] = { ...days[0], aNewerField: 1 };
    insertPlan({ days });
    expect(editableDraft(row())).toBeNull();
  });

  it('a template copy is the user’s own from the start, and a blank plan needs a lift', () => {
    const t = templateDraft(T.id)!;
    expect(t).toMatchObject({ source: 'copy', templateId: null, clientId: null, name: T.plan.name });
    expect(draftIssues(t)).toEqual([]);
    expect(templateDraft('not-a-template')).toBeNull();
    const b = setName(blankDraft('Day A'), 'My plan');
    expect(draftIssues(b).some((i) => i.dayKey === 'day-1' && i.field === 'lifts')).toBe(true);
  });
});

describe('edits', () => {
  it('new keys are unique across the plan’s day and lift keys', () => {
    let d = templateDraft(T.id)!;
    const k = newKey(d, 'day');
    d = addDay(d, 'Extra day');
    expect(d.days.at(-1)!.key).toBe(k);
    d = addLift(d, k, notIn(d.days.at(-1)!));
    const keys = d.days.flatMap((x) => [x.key, ...x.lifts.map((l) => l.key)]);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('a lift is added once a day, with progression by its load', () => {
    let d = templateDraft(T.id)!;
    const day = d.days[0]!;
    const before = day.lifts.length;
    d = addLift(d, day.key, day.lifts[0]!.exerciseId);
    expect(d.days[0]!.lifts).toHaveLength(before);
    d = addLift(d, day.key, 'not-a-lift');
    expect(d.days[0]!.lifts).toHaveLength(before);
    d = addLift(d, day.key, notIn(day));
    expect(d.days[0]!.lifts).toHaveLength(before + 1);
    expect(['double', 'reps']).toContain(d.days[0]!.lifts.at(-1)!.progression);
  });

  it('moves, removes and weekdays keep days and their weekdays together', () => {
    let d = templateDraft(T.id)!;
    d = setWeekday(d, d.days[0]!.key, 1);
    const [a, b] = [d.days[0]!.key, d.days[1]!.key];
    const wa = d.weekdays![0];
    d = moveDay(d, a, 1);
    expect(d.days.map((x) => x.key).slice(0, 2)).toEqual([b, a]);
    expect(d.weekdays![1]).toBe(wa);
    d = removeDay(d, a);
    expect(d.days.some((x) => x.key === a)).toBe(false);
    expect(d.weekdays).toHaveLength(d.days.length);
    d = addDay(d, 'Extra');
    expect(d.weekdays).toHaveLength(d.days.length);
    expect(new Set(d.weekdays).size).toBe(d.weekdays!.length);
    const last = d.days.at(-1)!;
    expect(draftIssues(addLift(d, last.key, notIn(last)))).toEqual([]);
  });

  it('the last day is never removed; weeks clamp and drop lighter weeks past the end', () => {
    let d = setName(blankDraft('Day A'), 'P');
    expect(removeDay(d, 'day-1').days).toHaveLength(1);
    d = toggleLighterWeek(setWeeks(d, 6), 6);
    d = toggleLighterWeek(d, 3);
    expect(d.lighterWeeks).toEqual([3, 6]);
    d = setWeeks(d, 4);
    expect(d.lighterWeeks).toEqual([3]);
    expect(setWeeks(d, 99).weeks).toBe(24);
    expect(toggleLighterWeek(d, 9).lighterWeeks).toEqual([3]);
  });

  it('lift and day numbers clamp to the schema’s ranges; an empty note is none', () => {
    let d = templateDraft(T.id)!;
    const day = d.days[0]!;
    const lift = day.lifts[0]!;
    d = setLiftFields(d, day.key, lift.key, { sets: 40, optionalSets: -2, restSec: 5, repMin: 0, note: '   ' });
    const l = d.days[0]!.lifts[0]!;
    expect([l.sets, l.optionalSets, l.restSec, l.repMin, l.note]).toEqual([10, 0, 15, 1, null]);
    d = setDayFields(d, day.key, { warmupMin: 99, finisherMin: -1 });
    expect([d.days[0]!.warmupMin, d.days[0]!.finisherMin]).toEqual([30, 0]);
  });

  it('supersets stay valid: a move that would split one isn’t offered; removing a lift takes it out of its group', () => {
    let d = templateDraft(T.id)!;
    const day = d.days[0]!;
    const [k0, k1, k2] = day.lifts.map((l) => l.key);
    d = { ...d, days: d.days.map((x, i) => (i === 0 ? { ...x, supersets: [{ keys: [k0!, k1!], restBetweenSec: 0, restAfterSec: 90 }] } : x)) };
    expect(draftIssues(d)).toEqual([]);
    expect(canMoveLift(d, day.key, k1!, 1)).toBe(false);
    expect(canMoveLift(d, day.key, k2!, -1)).toBe(false);
    expect(moveLift(d, day.key, k1!, 1)).toBe(d);
    const out = removeLift(d, day.key, k1!);
    expect(out.days[0]!.supersets).toEqual([]);
    expect(draftIssues(out)).toEqual([]);
  });

  it('the day cap counts the biggest week, warm-ups included', () => {
    let d = templateDraft(T.id)!;
    const day = d.days[0]!;
    const before = dayMostSets(d, day).sets;
    d = setLiftFields(d, day.key, day.lifts[0]!.key, { warmup: true });
    expect(dayMostSets(d, d.days[0]!).sets).toBeGreaterThanOrEqual(before);
  });
});

describe('per-week values v1 doesn’t edit', () => {
  it('are saved exactly as loaded, through renames, moves, set changes and added lifts', () => {
    const days = weekValuesDays();
    insertPlan({ days, weekSets: [{ fromWeek: 2, setsDelta: 1 }] });
    let d = loaded();
    const day = d.days[0]!;
    const lift = day.lifts[0]!;
    expect(hasWeekValues(lift)).toBe(true);
    d = setDayFields(d, day.key, { name: 'Renamed day' });
    d = setLiftFields(d, day.key, lift.key, { sets: 2, repMax: 10 });
    d = moveLift(d, day.key, lift.key, 1);
    d = addLift(d, day.key, notIn(day));
    saveDraft(db, d);
    const sent = ops()[0]![3] as { days: PlanDay[]; weekSets: unknown };
    const kept = sent.days[0]!.lifts.find((l) => l.key === lift.key)!;
    expect(kept.byWeek).toEqual(days[0]!.lifts[0]!.byWeek);
    expect(kept.repsByWeek).toEqual(days[0]!.lifts[0]!.repsByWeek);
    expect(kept.lighterLoadPct).toBe(85);
    expect(sent.weekSets).toEqual([{ fromWeek: 2, setsDelta: 1 }]);
  });
});

describe('saving', () => {
  it('a new plan is one create the input check takes; a template copy too', () => {
    let d = setName(blankDraft('Day A'), 'My plan');
    d = addLift(d, 'day-1', ALL_LIFTS[0]!);
    const id = saveDraft(db, d);
    saveDraft(db, templateDraft(T.id)!);
    const o = ops();
    expect(o.map((x) => [x[0], x[2]])).toEqual([['training_plans', 'create'], ['training_plans', 'create']]);
    expect(o[0]![1]).toBe(id);
    expect(o[0]![3]).toMatchObject({ source: 'scratch', templateId: null, name: 'My plan' });
    expect(o[1]![3]).toMatchObject({ source: 'copy', templateId: null });
  });

  it('a name-only edit sends the name; a template plan keeps its label', () => {
    insertPlan({ source: 'template', templateId: T.id });
    const d = setName(loaded(), 'Renamed');
    expect(ownPlanNotice(d)).toBe(false);
    saveDraft(db, d);
    expect(ops()).toEqual([['training_plans', 'p1', 'update', { name: 'Renamed' }]]);
  });

  it('a content edit to a template plan makes it the user’s own, in the same write', () => {
    insertPlan({ source: 'template', templateId: T.id });
    let d = loaded();
    d = setLiftFields(d, d.days[0]!.key, d.days[0]!.lifts[0]!.key, { restSec: 120 });
    expect(ownPlanNotice(d)).toBe(true);
    saveDraft(db, d);
    const p = ops()[0]![3] as Record<string, unknown>;
    expect(p).toMatchObject({ source: 'copy', templateId: null });
    expect(Object.keys(p).sort()).toEqual(['days', 'lighterLoadPct', 'lighterWeeks', 'source', 'templateId', 'weekSets', 'weeks']);
    expect(validateInput('training_plans', p, 'update')).toBeNull();
  });

  it('an edit undone is no write', () => {
    insertPlan();
    let d = loaded();
    const k = d.days[0]!.lifts[0]!.key;
    const sets = d.days[0]!.lifts[0]!.sets;
    d = setLiftFields(d, d.days[0]!.key, k, { sets: sets + 1 });
    d = setLiftFields(d, d.days[0]!.key, k, { sets, note: '' });
    expect(contentChanged(d)).toBe(false);
    saveDraft(db, d);
    expect(ops()).toEqual([]);
  });

  it('refuses a plan another device changed since it was loaded, and an invalid one, writing nothing', () => {
    insertPlan();
    const d = setName(loaded(), 'Renamed');
    db.update(trainingPlans).set({ revision: 4 }).run();
    expect(() => saveDraft(db, d)).toThrow(PlanChangedElsewhere);
    db.update(trainingPlans).set({ revision: 3 }).run();
    expect(() => saveDraft(db, setName(d, '  '))).toThrow();
    expect(ops()).toEqual([]);
  });

  it('issues name the day, lift and field, never the value', () => {
    insertPlan();
    let d = loaded();
    const day = d.days[0]!;
    d = setDayFields(d, day.key, { name: 'bad\u202Ename' });
    const issues = draftIssues(d);
    expect(issues).toContainEqual(expect.objectContaining({ dayKey: day.key, field: 'name' }));
    expect(JSON.stringify(issues)).not.toContain('bad');
  });

  it('the update check takes the shared PUT fields only', () => {
    expect(validateInput('training_plans', { active: true }, 'update')).toBeNull();
    expect(validateInput('training_plans', { name: 'X', revision: 9 }, 'update')).not.toBeNull();
    expect(validateInput('training_plans', { owner: 'x' }, 'update')).not.toBeNull();
  });
});

describe('review notes (QA 2 and QA 3 on #1173 and #1174)', () => {
  it('weeks stop at a lift’s latest week-by-week reps: a 12-week plan with reps from week 9 keeps 9', () => {
    const days = weekValuesDays();
    days[0]!.lifts[0]!.repsByWeek = [{ fromWeek: 9, repMin: 6, repMax: 8 }];
    insertPlan({ days, weeks: 12 });
    let d = loaded();
    expect(minWeeks(d)).toBe(9);
    d = setWeeks(d, 8);
    expect(d.weeks).toBe(9);
    expect(draftIssues(d)).toEqual([]);
    expect(minWeeks(templateDraft(T.id)!)).toBe(1);
  });

  it('a change to only the plan’s lighter-week load is a content change: a template plan becomes the user’s own', () => {
    insertPlan({ source: 'template', templateId: T.id, lighterWeeks: [4] });
    let d = loaded();
    expect(ownPlanNotice(d)).toBe(false);
    d = setLighterLoadPct(d, 85);
    expect(contentChanged(d)).toBe(true);
    expect(ownPlanNotice(d)).toBe(true);
    saveDraft(db, d);
    expect(ops()[0]![3]).toMatchObject({ lighterLoadPct: 85, source: 'copy', templateId: null });
  });
});

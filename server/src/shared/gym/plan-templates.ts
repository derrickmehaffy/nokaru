import type { PlanDay, PlanLift } from './plans';
import { EXERCISE_LIBRARY } from './library';
import { PLAN_TREE_TEMPLATES } from './plan-tree-data';

/**
 * Plan templates (docs/contracts/training-plans.md §4): starting points for a new plan, static and
 * bundled like the library. A client starting from one copies `plan` into a new plan (`source:
 * 'template'`, `templateId: id`); the server never fills one in, and none is stored. The first is
 * Nokaru's built-in plan as a plan; the others are examples built only from library lifts (from
 * Site's web prototype, web/src/data/plans/templates.ts).
 */
/** plan-tree.md §2: where a template sits. `any` is `maintain-2` only: reachable from every level. */
export type PlanLevel = 'beginner' | 'intermediate' | 'advanced' | 'any';
export interface PlanBranch {
  split: 'full-body' | 'upper-lower' | 'push-pull-legs' | 'upper-lower-ppl' | 'strength-block' | 'maintenance';
  focus: 'general' | 'muscle' | 'strength';
  gear: 'machines' | 'barbell' | 'dumbbells' | 'home' | 'mixed' | 'full-gym';
  /** The two short-session plans only. */
  minutes?: 30;
}

export interface PlanTemplate {
  id: string;
  name: string;
  summary: string;
  /** What the lifts need, in plain words. */
  equipment: string;
  /**
   * plan-tree.md §2: labels only (training-plans.md §7, Security on #884). Never copied into a user's
   * plan, and nothing uses them to skip or relax a check on a plan's content.
   */
  level: PlanLevel;
  branch: PlanBranch;
  /** The plans it leads to; `next[0]` is the default suggestion, not necessarily a step up. */
  next: string[];
  /** One line on who should pick something else (≤ 80 characters). */
  notFor?: string;
  plan: {
    name: string;
    weeks: number;
    days: PlanDay[];
    /** One per day, 0 = Sunday … 6 = Saturday (`Date.getDay`), or null: a suggestion only. */
    weekdays: number[] | null;
    lighterWeeks: number[];
    weekSets: Array<{ fromWeek: number; setsDelta: number }>;
    /** plan-week-values.md §2: the lighter-week load, on templates with lighter weeks (Research 39). */
    lighterLoadPct?: number;
  };
}

/** A lift with the examples' defaults; `key` is unique within its template. */
const lift = (key: string, exerciseId: string, o: Partial<PlanLift> = {}): PlanLift => ({
  key,
  exerciseId,
  sets: 3,
  optionalSets: 0,
  repMin: 8,
  repMax: 12,
  restSec: 90,
  warmup: false,
  progression: 'double',
  startWeight: null,
  note: null,
  ...o,
});
const day = (key: string, name: string, lifts: PlanLift[], warmupMin = 5, finisherMin = 0): PlanDay => ({ key, name, lifts, warmupMin, finisherMin });
/** A day's lifts, keyed `<day>-<n>` so keys stay unique across the plan. */
const lifts = (dayKey: string, list: Array<[string, Partial<PlanLift>?]>): PlanLift[] => list.map(([id, o], i) => lift(`${dayKey}-${i + 1}`, id, o ?? {}));

type LibraryMain = { id: string; warmupSet?: boolean; sets?: string };
const durationOf = (id: string): number => (EXERCISE_LIBRARY.cardio as ReadonlyArray<{ id: string; durationMinutes?: number }>).find((c) => c.id === id)?.durationMinutes ?? 0;

/**
 * §4: the built-in plan as a plan. Each lift's `byWeek` gives 1 + 1 in week 1, then 2 + 1 (2 + 0 for
 * `sets: "always 2"`, the shoulder press), as `setsFor`. Its rep range is the progression rule's,
 * 8–12 (back off under 8, add weight at 12), so its hints are the built-in plan's exactly (§6); the
 * library shows 10–12 as the target. No scheduled lighter weeks: lighter is the user's choice on the
 * day, which setsInWeek takes as `{ lighter: true }`.
 */
function builtIn(): Base {
  const mains = (EXERCISE_LIBRARY.program.order as readonly string[])
    .map((id) => (EXERCISE_LIBRARY.exercises as ReadonlyArray<LibraryMain>).find((e) => e.id === id))
    .filter((e): e is LibraryMain => !!e);
  const make = (d: number) =>
    mains.map((e) => {
      const optional = e.sets === 'always 2' ? 0 : 1;
      return lift(`d${d}-${e.id}`.slice(0, 16), e.id, {
        sets: 2,
        optionalSets: optional,
        byWeek: [
          { fromWeek: 1, sets: 1, optionalSets: 1 },
          { fromWeek: 2, sets: 2, optionalSets: optional },
        ],
        repMin: 8,
        repMax: 12,
        restSec: 90,
        warmup: e.warmupSet === true,
      });
    });
  return {
    id: EXERCISE_LIBRARY.program.id,
    name: 'Nokaru starter plan',
    summary: 'Six machine lifts, the same session three times a week, for 12 weeks. Week 1 starts with one set each, plus one if you feel good.',
    equipment: 'Machines found in most gyms',
    plan: {
      name: 'Nokaru starter plan',
      weeks: 12,
      days: [1, 2, 3].map((d) => day(`day-${d}`, `Session ${d}`, make(d), durationOf('warmup-bike'), durationOf('finisher-easy'))),
      weekdays: [1, 3, 5],
      lighterWeeks: [],
      weekSets: [],
    },
  };
}

/** A template before its tree metadata. */
type Base = Omit<PlanTemplate, 'level' | 'branch' | 'next' | 'notFor'>;

/** The four templates on main before the tree: the built-in plan and Site's three examples. */
const ORIGINAL: Base[] = [
  builtIn(),
  {
    id: 'full-body-dumbbells-3',
    name: 'Full body with dumbbells',
    // Its two days are A and B, so a week is two sessions (QA 2 on the plan library, PM)
    summary: 'Two full-body sessions, A and B, twice a week for 8 weeks. A lighter week at week 4 and 8.',
    equipment: 'Dumbbells and a bench',
    plan: {
      name: 'Full body with dumbbells',
      weeks: 8,
      days: [
        day('a', 'Full body A', lifts('a', [['goblet-squat'], ['db-bench'], ['db-row'], ['db-rdl'], ['db-lateral-raise', { repMin: 12, repMax: 15, restSec: 60 }], ['dead-bug', { sets: 2, restSec: 45, progression: 'reps' }]])),
        day('b', 'Full body B', lifts('b', [['db-split-squat'], ['incline-db-press'], ['chest-supported-db-row'], ['db-hip-thrust'], ['db-curl', { repMin: 10, repMax: 15, restSec: 60 }], ['db-overhead-extension', { repMin: 10, repMax: 15, restSec: 60 }]])),
      ],
      weekdays: null,
      lighterWeeks: [4, 8],
      weekSets: [],
    },
  },
  {
    id: 'upper-lower-4',
    name: 'Upper and lower, four days',
    summary: 'Upper body and lower body, twice each a week, for 10 weeks. Heavier compound lifts first.',
    equipment: 'Barbell, dumbbells, cables and machines',
    plan: {
      name: 'Upper and lower',
      weeks: 10,
      days: [
        day('upper-1', 'Upper 1', lifts('u1', [['incline-db-press', { repMin: 6, repMax: 10, restSec: 120 }], ['seated-row'], ['db-shoulder-press'], ['lat-pulldown'], ['cable-pushdown', { sets: 2, repMin: 10, repMax: 15, restSec: 60 }], ['hammer-curl', { sets: 2, repMin: 10, repMax: 15, restSec: 60 }]])),
        day('lower-1', 'Lower 1', lifts('l1', [['leg-press', { restSec: 120, warmup: true }], ['db-rdl'], ['leg-extension', { repMin: 10, repMax: 15, restSec: 60 }], ['seated-leg-curl'], ['standing-calf-raise', { repMin: 10, repMax: 15, restSec: 60 }], ['pallof-press', { sets: 2, repMin: 10, repMax: 12, restSec: 45, progression: 'reps' }]])),
        day('upper-2', 'Upper 2', lifts('u2', [['chest-press', { warmup: true }], ['cable-row'], ['high-incline-db-press'], ['assisted-pullup'], ['face-pull', { repMin: 12, repMax: 15, restSec: 60 }], ['db-lateral-raise', { repMin: 12, repMax: 15, restSec: 60 }]])),
        day('lower-2', 'Lower 2', lifts('l2', [['goblet-squat', { restSec: 120 }], ['db-hip-thrust'], ['db-walking-lunge'], ['lying-leg-curl'], ['seated-calf-raise', { repMin: 12, repMax: 15, restSec: 60 }], ['dead-bug', { sets: 2, restSec: 45, progression: 'reps' }]])),
      ],
      weekdays: [1, 2, 4, 5],
      lighterWeeks: [5, 10],
      weekSets: [],
    },
  },
  {
    id: 'two-day-minimal',
    name: 'Two days, the essentials',
    summary: 'Five lifts that cover the whole body, twice a week, for 6 weeks. For busy weeks or a gentle start.',
    equipment: 'Machines',
    plan: {
      name: 'Two days, the essentials',
      weeks: 6,
      days: [
        day('one', 'Day 1', lifts('one', [['leg-press', { sets: 2, optionalSets: 1, warmup: true }], ['chest-press', { sets: 2, optionalSets: 1 }], ['seated-row', { sets: 2, optionalSets: 1 }], ['seated-leg-curl', { sets: 2 }], ['shoulder-press', { sets: 2 }]]), 5, 10),
        day('two', 'Day 2', lifts('two', [['leg-press', { sets: 2, optionalSets: 1, warmup: true }], ['chest-press', { sets: 2, optionalSets: 1 }], ['lat-pulldown', { sets: 2, optionalSets: 1 }], ['glute-bridge', { sets: 2 }], ['db-lateral-raise', { sets: 2, repMin: 12, repMax: 15, restSec: 60 }]]), 5, 10),
      ],
      weekdays: [2, 5],
      lighterWeeks: [],
      // As the web prototype has it (a no-op: setsDelta 0)
      weekSets: [{ fromWeek: 1, setsDelta: 0 }],
    },
  },
];

const NOT_FOR_ADVANCED = 'Not for your first year of lifting: start with a beginner plan.';
type Meta = Pick<PlanTemplate, 'level' | 'branch' | 'next' | 'notFor'>;
const at = (level: PlanLevel, split: PlanBranch['split'], focus: PlanBranch['focus'], gear: PlanBranch['gear'], next: string[], extra: Partial<Meta> & { minutes?: 30 } = {}): Meta => {
  const { minutes, ...rest } = extra;
  return { level, branch: { split, focus, gear, ...(minutes ? { minutes } : {}) }, next, ...(level === 'advanced' ? { notFor: NOT_FOR_ADVANCED } : {}), ...rest };
};

/** plan-tree.md §3: every template's metadata, in display order (the built-in plan first). */
const TREE: ReadonlyArray<[string, Meta]> = [
  ['beginner-fatloss-machines', at('beginner', 'full-body', 'general', 'machines', ['machines-full-body-3'])],
  ['two-day-minimal', at('beginner', 'full-body', 'general', 'machines', ['beginner-fatloss-machines', 'full-body-30-3'])],
  ['full-body-dumbbells-3', at('beginner', 'full-body', 'general', 'dumbbells', ['upper-lower-dumbbells-4', 'home-dumbbells-3'])],
  ['home-bodyweight-band-3', at('beginner', 'full-body', 'general', 'home', ['full-body-dumbbells-3', 'home-dumbbells-3'])],
  ['machines-full-body-3', at('beginner', 'full-body', 'general', 'machines', ['upper-lower-4', 'upper-lower-machines-4', 'full-body-muscle-3', 'full-body-strength-3'])],
  ['full-body-30-3', at('beginner', 'full-body', 'general', 'mixed', ['upper-lower-30-4', 'machines-full-body-3'], { minutes: 30 })],
  ['upper-lower-4', at('intermediate', 'upper-lower', 'general', 'mixed', ['upper-lower-ppl-5', 'push-pull-legs-6'])],
  ['full-body-strength-3', at('intermediate', 'full-body', 'strength', 'barbell', ['upper-lower-strength-4', 'full-body-advanced-3'])],
  ['upper-lower-dumbbells-4', at('intermediate', 'upper-lower', 'general', 'dumbbells', ['dumbbell-advanced-4'])],
  ['upper-lower-machines-4', at('intermediate', 'upper-lower', 'general', 'machines', ['upper-lower-ppl-5', 'push-pull-legs-6'])],
  ['full-body-muscle-3', at('intermediate', 'full-body', 'muscle', 'mixed', ['full-body-advanced-3', 'upper-lower-4'])],
  ['home-dumbbells-3', at('intermediate', 'full-body', 'general', 'home', ['upper-lower-dumbbells-4', 'dumbbell-advanced-4'])],
  ['upper-lower-30-4', at('intermediate', 'upper-lower', 'general', 'mixed', ['upper-lower-4', 'maintain-2'], { minutes: 30 })],
  ['upper-lower-strength-4', at('intermediate', 'upper-lower', 'strength', 'barbell', ['strength-block-4', 'upper-lower-ppl-5'])],
  ['push-pull-legs-6', at('advanced', 'push-pull-legs', 'muscle', 'full-gym', ['upper-lower-ppl-5', 'maintain-2'])],
  ['upper-lower-ppl-5', at('advanced', 'upper-lower-ppl', 'muscle', 'full-gym', ['push-pull-legs-6', 'strength-block-4', 'maintain-2'])],
  ['strength-block-4', at('advanced', 'strength-block', 'strength', 'barbell', ['upper-lower-ppl-5', 'maintain-2'])],
  ['dumbbell-advanced-4', at('advanced', 'upper-lower', 'general', 'dumbbells', ['maintain-2'])],
  ['full-body-advanced-3', at('advanced', 'full-body', 'muscle', 'full-gym', ['upper-lower-ppl-5', 'maintain-2'])],
  ['maintain-2', at('any', 'maintenance', 'general', 'mixed', [])],
];

const BASES = new Map<string, Base>([...ORIGINAL, ...PLAN_TREE_TEMPLATES].map((t) => [t.id, t]));

/**
 * plan-week-values.md (#1003) with Research 39's defaults (docs/research/library/39):
 * - every template with lighter weeks drops to 90% on them;
 * - in the six block plans, the main barbell lifts change reps by block and drop to 85%. Pattern B
 *   is two blocks: the lift's range +2 reps at each end until the first lighter week (which keeps
 *   it), then its own range. Pattern C (strength-block-4) is three: 5–8, 4–6, then its own 3–5.
 * Everything else keeps one range all plan (pattern A). Keyed by lift key; each entry's last block
 * is the lift's own range.
 */
export const TEMPLATE_LIGHTER_LOAD_PCT = 90;
export const TEMPLATE_MAIN_LIFT_LIGHTER_PCT = 85;
type Block = [fromWeek: number, repMin: number, repMax: number];
const TEMPLATE_WEEK_REPS: Readonly<Record<string, Readonly<Record<string, readonly Block[]>>>> = {
  // B: weeks 1–5 +2, from 6 their own 4–6
  'full-body-strength-3': {
    'a-1': [[1, 6, 8], [6, 4, 6]],
    'a-2': [[1, 6, 8], [6, 4, 6]],
    'b-1': [[1, 6, 8], [6, 4, 6]],
    'b-2': [[1, 6, 8], [6, 4, 6]],
  },
  // B: weeks 1–5 +2 (deadlift 5–7), from 6 their own
  'upper-lower-strength-4': {
    'u1-1': [[1, 6, 8], [6, 4, 6]],
    'l1-1': [[1, 6, 8], [6, 4, 6]],
    'u2-1': [[1, 6, 8], [6, 4, 6]],
    'l2-1': [[1, 5, 7], [6, 3, 5]],
  },
  // B: bench and squat 7–10 in weeks 1–6, from 7 their own 5–8
  'push-pull-legs-6': {
    'push1-1': [[1, 7, 10], [7, 5, 8]],
    'legs1-1': [[1, 7, 10], [7, 5, 8]],
  },
  // B: bench, overhead press, squat and RDL +2 in weeks 1–6, from 7 their own
  'upper-lower-ppl-5': {
    'upper-1': [[1, 7, 10], [7, 5, 8]],
    'upper-3': [[1, 8, 10], [7, 6, 8]],
    'lower-1': [[1, 6, 8], [7, 4, 6]],
    'lower-2': [[1, 8, 10], [7, 6, 8]],
  },
  // C: 5–8, 4–6, then their own 3–5 (lighter weeks 4, 8 and 12 keep the block they close)
  'strength-block-4': {
    'squat-1': [[1, 5, 8], [5, 4, 6], [9, 3, 5]],
    'bench-1': [[1, 5, 8], [5, 4, 6], [9, 3, 5]],
    'deadlift-1': [[1, 5, 8], [5, 4, 6], [9, 3, 5]],
    'press-1': [[1, 5, 8], [5, 4, 6], [9, 3, 5]],
  },
  // B: squat 7–10 and deadlift 6–8 in weeks 1–6, from 7 their own
  'full-body-advanced-3': {
    'a-1': [[1, 7, 10], [7, 5, 8]],
    'b-1': [[1, 6, 8], [7, 4, 6]],
  },
};

/** A template's plan with its week values (above); a key that isn't in the plan is a build error. */
function withWeekValues(id: string, plan: Base['plan']): Base['plan'] {
  const reps = TEMPLATE_WEEK_REPS[id] ?? {};
  const keys = new Set(plan.days.flatMap((d) => d.lifts.map((l) => l.key)));
  for (const key of Object.keys(reps)) if (!keys.has(key)) throw new Error(`plan-templates: ${id} has no lift ${key}`);
  const days = plan.days.map((d) => ({
    ...d,
    lifts: d.lifts.map((l) => {
      const blocks = reps[l.key];
      if (!blocks) return l;
      const repsByWeek: NonNullable<PlanLift['repsByWeek']> = blocks.map(([fromWeek, repMin, repMax]) => ({ fromWeek, repMin, repMax }));
      return { ...l, repsByWeek, lighterLoadPct: TEMPLATE_MAIN_LIFT_LIGHTER_PCT };
    }),
  }));
  return { ...plan, days, ...(plan.lighterWeeks.length > 0 ? { lighterLoadPct: TEMPLATE_LIGHTER_LOAD_PCT } : {}) };
}

export const PLAN_TEMPLATES: readonly PlanTemplate[] = Object.freeze(
  TREE.map(([id, meta]) => {
    const base = BASES.get(id);
    if (!base) throw new Error(`plan-templates: no template ${id}`);
    return { ...base, ...meta, plan: withWeekValues(id, base.plan) };
  })
);

/** plan-tree.md §2: days a week aren't stored; a plan's week is one pass through its days. */
export const daysPerWeek = (template: Pick<PlanTemplate, 'plan'>): number => template.plan.days.length;

/** plan-tree.md §4: the move-up signals, from data Nokaru already stores (Research §4.1). */
export type MoveUpSignal = 'trainingWeeks' | 'consistency' | 'plansDone' | 'stalledShare' | 'medianRate';
export interface MoveUpCriterion {
  signal: MoveUpSignal;
  op: '>=' | '<';
  value: number;
  /** plansDone only: finished plans at this level, each at or above this consistency. */
  level?: 'beginner' | 'intermediate';
  minConsistency?: number;
}
export interface MoveUpRule {
  to: 'intermediate' | 'advanced';
  /** Every one holds… */
  all: MoveUpCriterion[];
  /** …and at least one of these. */
  any: MoveUpCriterion[];
}

/**
 * plan-tree.md §4: one table by level. Suggestions only, never a gate (training-plans.md §7): the
 * offer is never automatic and the user can stay where they are.
 */
export const MOVE_UP: { readonly beginner: MoveUpRule; readonly intermediate: MoveUpRule } = Object.freeze({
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
} satisfies Record<string, MoveUpRule>);

const plans = (n: number, level: string) => (n === 1 ? `a${level === 'intermediate' ? 'n' : ''} ${level} plan` : `${n} ${level} plans`);

/** plan-tree.md §4: one criterion in plain words, the same on the phone and the web (Site). */
export function moveUpLabel(c: MoveUpCriterion): string {
  switch (c.signal) {
    case 'trainingWeeks':
      return `Trained for at least ${c.value} weeks`;
    case 'consistency':
      return c.value === 0.75
        ? 'Did at least 3 of every 4 planned sessions over the last 8 weeks'
        : `Did at least ${Math.round(c.value * 100)}% of your planned sessions over the last 8 weeks`;
    case 'plansDone': {
      const done = `Finished ${plans(c.value, c.level ?? 'beginner')}`;
      return c.minConsistency !== undefined ? `${done}, each with at least ${Math.round(c.minConsistency * 100)}% of sessions done` : done;
    }
    case 'stalledShare':
      return c.value === 0.5
        ? "Half or more of your main lifts haven't gone up over their last 4 sessions"
        : `${Math.round(c.value * 100)}% or more of your main lifts haven't gone up over their last 4 sessions`;
    case 'medianRate':
      return `Your main lifts went up less than one step every ${Math.round(1 / c.value)} weeks on your last intermediate plan`;
  }
}

export const PLAN_TEMPLATE_IDS: ReadonlySet<string> = new Set(PLAN_TEMPLATES.map((t) => t.id));

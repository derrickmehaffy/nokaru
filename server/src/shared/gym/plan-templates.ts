import type { PlanDay, PlanLift } from './plans';
import { EXERCISE_LIBRARY } from './library';

/**
 * Plan templates (docs/contracts/training-plans.md §4): starting points for a new plan, static and
 * bundled like the library. A client starting from one copies `plan` into a new plan (`source:
 * 'template'`, `templateId: id`); the server never fills one in, and none is stored. The first is
 * Nokaru's built-in plan as a plan; the others are examples built only from library lifts (from
 * Site's web prototype, web/src/data/plans/templates.ts).
 */
export interface PlanTemplate {
  id: string;
  name: string;
  summary: string;
  /** What the lifts need, in plain words. */
  equipment: string;
  plan: {
    name: string;
    weeks: number;
    days: PlanDay[];
    /** One per day, 0 = Sunday … 6 = Saturday (`Date.getDay`), or null: a suggestion only. */
    weekdays: number[] | null;
    lighterWeeks: number[];
    weekSets: Array<{ fromWeek: number; setsDelta: number }>;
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
function builtIn(): PlanTemplate {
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

export const PLAN_TEMPLATES: readonly PlanTemplate[] = Object.freeze([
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
] satisfies PlanTemplate[]);

export const PLAN_TEMPLATE_IDS: ReadonlySet<string> = new Set(PLAN_TEMPLATES.map((t) => t.id));

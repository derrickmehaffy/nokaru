/**
 * Plan templates: starting points for a new plan. The first is Nokaru's own built-in plan (the
 * program in EXERCISE_LIBRARY), expressed in the plan contract, so a user can copy it and change
 * it. The others are examples built only from library lifts.
 *
 * Proposed to live in `server/src/shared/gym/plan-templates.ts`, shared with the app and the server.
 */
import { EXERCISE_LIBRARY } from '@nokaru/shared/gym/library';
import type { PlanDay, PlanLift, TrainingPlanInput } from './contract';

export interface PlanTemplate {
  id: string;
  name: string;
  summary: string;
  /** What the lifts need, in plain words. */
  equipment: string;
  plan: Omit<TrainingPlanInput, 'clientId' | 'active' | 'source' | 'templateId'>;
}

let n = 0;
const lift = (exerciseId: string, o: Partial<PlanLift> = {}): PlanLift => ({
  key: `l${++n}`,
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

/** The built-in plan: the same six machine lifts three times a week for 12 weeks. */
function builtIn(): PlanTemplate {
  const order = EXERCISE_LIBRARY.program.order.filter((id) => EXERCISE_LIBRARY.exercises.some((e) => e.id === id));
  const make = (d: number) =>
    order.map((id) => {
      const e = EXERCISE_LIBRARY.exercises.find((x) => x.id === id)!;
      const alwaysTwo = (e as { sets?: string }).sets === 'always 2';
      return lift(id, {
        // Until shared/gym/plan-templates.ts lands, the lift keys are ours; the web will import the
        // server's template then, so a copy round-trips exactly.
        key: `d${d}-${id}`.slice(0, 16),
        sets: 2,
        optionalSets: alwaysTwo ? 0 : 1,
        // #830: week 1 is one set plus an optional one; from week 2, two plus one (the shoulder press: two).
        byWeek: [
          { fromWeek: 1, sets: 1, optionalSets: 1 },
          { fromWeek: 2, sets: 2, optionalSets: alwaysTwo ? 0 : 1 },
        ],
        // The progression rule's lines (8–12), as the server's template, so hints match the built-in
        // plan exactly; the library's 10–12 is the target shown on the lift.
        repMin: 8,
        repMax: 12,
        restSec: 90,
        warmup: Boolean(e.warmupSet),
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
      days: [1, 2, 3].map((d) => day(`day-${d}`, `Session ${d}`, make(d), 5, 10)),
      weekdays: [1, 3, 5],
      lighterWeeks: [],
      weekSets: [],
    },
  };
}

export const PLAN_TEMPLATES: readonly PlanTemplate[] = [
  builtIn(),
  {
    id: 'full-body-dumbbells-3',
    name: 'Full body with dumbbells',
    summary: 'Two alternating full-body sessions, three times a week, for 8 weeks. A lighter week at week 4 and 8.',
    equipment: 'Dumbbells and a bench',
    plan: {
      name: 'Full body with dumbbells',
      weeks: 8,
      days: [
        day('a', 'Full body A', [lift('goblet-squat'), lift('db-bench'), lift('db-row'), lift('db-rdl'), lift('db-lateral-raise', { repMin: 12, repMax: 15, restSec: 60 }), lift('dead-bug', { sets: 2, repMin: 8, repMax: 12, restSec: 45, progression: 'reps' })]),
        day('b', 'Full body B', [lift('db-split-squat'), lift('incline-db-press'), lift('chest-supported-db-row'), lift('db-hip-thrust'), lift('db-curl', { repMin: 10, repMax: 15, restSec: 60 }), lift('db-overhead-extension', { repMin: 10, repMax: 15, restSec: 60 })]),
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
        day('upper-1', 'Upper 1', [lift('incline-db-press', { repMin: 6, repMax: 10, restSec: 120 }), lift('seated-row', { repMin: 8, repMax: 12 }), lift('db-shoulder-press'), lift('lat-pulldown'), lift('cable-pushdown', { sets: 2, repMin: 10, repMax: 15, restSec: 60 }), lift('hammer-curl', { sets: 2, repMin: 10, repMax: 15, restSec: 60 })]),
        day('lower-1', 'Lower 1', [lift('leg-press', { repMin: 8, repMax: 12, restSec: 120, warmup: true }), lift('db-rdl'), lift('leg-extension', { repMin: 10, repMax: 15, restSec: 60 }), lift('seated-leg-curl'), lift('standing-calf-raise', { repMin: 10, repMax: 15, restSec: 60 }), lift('pallof-press', { sets: 2, repMin: 10, repMax: 12, restSec: 45, progression: 'reps' })]),
        day('upper-2', 'Upper 2', [lift('chest-press', { warmup: true }), lift('cable-row'), lift('high-incline-db-press'), lift('assisted-pullup'), lift('face-pull', { repMin: 12, repMax: 15, restSec: 60 }), lift('db-lateral-raise', { repMin: 12, repMax: 15, restSec: 60 })]),
        day('lower-2', 'Lower 2', [lift('goblet-squat', { repMin: 8, repMax: 12, restSec: 120 }), lift('db-hip-thrust'), lift('db-walking-lunge', { repMin: 8, repMax: 12 }), lift('lying-leg-curl'), lift('seated-calf-raise', { repMin: 12, repMax: 15, restSec: 60 }), lift('dead-bug', { sets: 2, restSec: 45, progression: 'reps' })]),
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
        day('one', 'Day 1', [lift('leg-press', { sets: 2, optionalSets: 1, warmup: true }), lift('chest-press', { sets: 2, optionalSets: 1 }), lift('seated-row', { sets: 2, optionalSets: 1 }), lift('seated-leg-curl', { sets: 2 }), lift('shoulder-press', { sets: 2 })], 5, 10),
        day('two', 'Day 2', [lift('leg-press', { key: 'two-leg-press', sets: 2, optionalSets: 1, warmup: true }), lift('chest-press', { key: 'two-chest', sets: 2, optionalSets: 1 }), lift('lat-pulldown', { sets: 2, optionalSets: 1 }), lift('glute-bridge', { sets: 2 }), lift('db-lateral-raise', { sets: 2, repMin: 12, repMax: 15, restSec: 60 })], 5, 10),
      ],
      weekdays: [2, 5],
      lighterWeeks: [],
      weekSets: [{ fromWeek: 1, setsDelta: 0 }],
    },
  },
];

import type { PlanDay, PlanLift } from './plans';
import { EXERCISE_LIBRARY } from './library';

/**
 * Plan templates (docs/contracts/training-plans.md §4): static and bundled, like the library. A
 * client starting from one copies it into a new plan (`source: 'template'`, `templateId`); the
 * server never fills one in, and none is stored.
 */
export interface PlanTemplate {
  id: string;
  name: string;
  weeks: number;
  days: PlanDay[];
  lighterWeeks: number[];
  weekSets: Array<{ fromWeek: number; setsDelta: number }>;
}

type LibraryMain = { id: string; restSeconds?: number; warmupSet?: boolean; sets?: string };
const MAINS = EXERCISE_LIBRARY.exercises as ReadonlyArray<LibraryMain>;
const durationOf = (id: string): number => (EXERCISE_LIBRARY.cardio as ReadonlyArray<{ id: string; durationMinutes?: number }>).find((c) => c.id === id)?.durationMinutes ?? 0;

/** Short keys for the six slots: a lift key is unique across the plan, so each day prefixes them. */
const SLOT_KEYS: Readonly<Record<string, string>> = {
  'leg-press': 'leg',
  'chest-press': 'chest',
  'seated-row': 'row',
  'lat-pulldown': 'lat',
  'seated-leg-curl': 'curl',
  'shoulder-press': 'press',
};

/**
 * The built-in plan's lift as a plan lift: 1 + 1 in week 1, then 2 + 1 (2 + 0 for `sets: "always
 * 2"`, the shoulder press), as `setsFor`. The rep range is the progression rule's, 8–12 (back off
 * under 8, add weight at 12), so the template's hints are the built-in plan's exactly (§6).
 */
const builtInLift = (dayKey: string, main: LibraryMain): PlanLift => {
  const optionalFromWeek2 = main.sets === 'always 2' ? 0 : 1;
  return {
    key: `${dayKey}-${SLOT_KEYS[main.id]}`,
    exerciseId: main.id,
    sets: 2,
    optionalSets: optionalFromWeek2,
    byWeek: [
      { fromWeek: 1, sets: 1, optionalSets: 1 },
      { fromWeek: 2, sets: 2, optionalSets: optionalFromWeek2 },
    ],
    repMin: 8,
    repMax: 12,
    restSec: main.restSeconds ?? 90,
    warmup: main.warmupSet === true,
    progression: 'double',
    startWeight: null,
    note: null,
  };
};

const builtInDay = (n: number): PlanDay => {
  const key = `d${n}`;
  return {
    key,
    name: `Day ${n}`,
    lifts: MAINS.filter((m) => m.id in SLOT_KEYS).map((m) => builtInLift(key, m)),
    warmupMin: durationOf('warmup-bike'),
    finisherMin: durationOf('finisher-easy'),
  };
};

export const PLAN_TEMPLATES: readonly PlanTemplate[] = Object.freeze([
  {
    // §4: the built-in plan as a plan. It has no scheduled lighter weeks: lighter is the user's
    // choice on the day, which setsInWeek takes as `{ lighter: true }`
    id: 'beginner-fatloss-machines',
    name: 'Beginner machines',
    weeks: 12,
    days: [builtInDay(1), builtInDay(2), builtInDay(3)],
    lighterWeeks: [],
    weekSets: [],
  },
]);

export const PLAN_TEMPLATE_IDS: ReadonlySet<string> = new Set(PLAN_TEMPLATES.map((t) => t.id));
